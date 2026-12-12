// Сервер без зависимостей: отдаёт index.html и config.js, а запросы /api/* проксирует
// на backend по внутренней сети. Backend наружу не опубликован: браузер видит только этот адрес.
import { createServer, request as httpRequest } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);

// внутренний адрес backend, например http://backend.railway.internal:3000
const backendUrl = new URL((process.env.BACKEND_URL || '').trim() || 'http://localhost:3001');
// страница обращается к API на своём же адресе, поэтому CORS не нужен
const apiUrl = '';

const html = await readFile(path.join(root, 'index.html'));
const config = Buffer.from(`window.APP_CONFIG = ${JSON.stringify({ apiUrl })};\n`);

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  // скрипты и стили встроены в страницу, остальное только со своего адреса и API
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
};

const routes = new Map([
  ['/', { body: html, type: 'text/html; charset=utf-8' }],
  ['/index.html', { body: html, type: 'text/html; charset=utf-8' }],
  ['/config.js', { body: config, type: 'text/javascript; charset=utf-8' }],
  ['/health', { body: Buffer.from('ok'), type: 'text/plain; charset=utf-8' }]
]);

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host']);

function proxy(req, res) {
  const forwarded = {};
  for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name)) forwarded[name] = value;
  // цепочка адресов для лимитов backend: клиент, edge Railway, этот сервис
  forwarded['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
  const upstream = httpRequest({
    protocol: backendUrl.protocol, hostname: backendUrl.hostname, port: backendUrl.port,
    method: req.method, path: req.url, headers: forwarded, timeout: 15000
  }, answer => {
    const out = {};
    for (const [name, value] of Object.entries(answer.headers)) if (!HOP.has(name)) out[name] = value;
    res.writeHead(answer.statusCode || 502, { ...out, ...headers, 'Cache-Control': 'no-store' });
    answer.pipe(res);
  });
  const fail = () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
    res.end('{"error":"Сервис временно недоступен"}');
  };
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', fail);
  req.pipe(upstream);
}

createServer((req, res) => {
  if (new URL(req.url, 'http://x').pathname.startsWith('/api/')) return proxy(req, res);
  const route = req.method === 'GET' || req.method === 'HEAD' ? routes.get(new URL(req.url, 'http://x').pathname) : undefined;
  if (!route) {
    res.writeHead(req.method === 'GET' || req.method === 'HEAD' ? 404 : 405, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Type': route.type, 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : route.body);
}).listen(port, '0.0.0.0', () => {
  console.log(`frontend слушает порт ${port}, backend: ${backendUrl.origin}`);
});
