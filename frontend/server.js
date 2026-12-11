// Статический сервер без зависимостей. Отдаёт только index.html и config.js,
// поэтому server.js, package.json и прочее наружу не попадает.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);

// адрес API берётся из переменной окружения: страница не пересобирается при смене адреса
const apiUrl = (process.env.API_URL || '').trim().replace(/\/+$/, '');
const apiOrigin = apiUrl ? new URL(apiUrl).origin : '';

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
    `connect-src 'self' ${apiOrigin}`.trim(),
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

createServer((req, res) => {
  const route = req.method === 'GET' || req.method === 'HEAD' ? routes.get(new URL(req.url, 'http://x').pathname) : undefined;
  if (!route) {
    res.writeHead(req.method === 'GET' || req.method === 'HEAD' ? 404 : 405, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Type': route.type, 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : route.body);
}).listen(port, '0.0.0.0', () => {
  console.log(`frontend слушает порт ${port}, API: ${apiUrl || '(не задан)'}`);
});
