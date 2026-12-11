import { createApp } from './app.js';
import { createPool, migrate } from './db.js';

const { DATABASE_URL, FRONTEND_ORIGIN = '', ADMIN_TOKEN = '', PORT = '3000' } = process.env;

if (!DATABASE_URL) {
  console.error('DATABASE_URL не задан');
  process.exit(1);
}

// адреса фронтенда через запятую; без слэша в конце, как их отправляет браузер
const allowedOrigins = FRONTEND_ORIGIN.split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
if (allowedOrigins.length === 0) console.warn('FRONTEND_ORIGIN не задан: браузеры не смогут обращаться к API');

// короткий токен — это не защита, поэтому удаление администратором тогда выключено
const adminToken = ADMIN_TOKEN.length >= 16 ? ADMIN_TOKEN : '';
if (ADMIN_TOKEN && !adminToken) console.warn('ADMIN_TOKEN короче 16 символов и проигнорирован');

const pool = createPool(DATABASE_URL);

// база при первом запуске может подниматься одновременно с сервисом
async function withRetry(task, attempts = 10, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await task();
    } catch (error) {
      if (i >= attempts) throw error;
      console.warn(`база недоступна (${error.message}), попытка ${i}/${attempts}`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}

await withRetry(() => migrate(pool));

const server = createApp({ pool, allowedOrigins, adminToken }).listen(Number(PORT), '0.0.0.0', () => {
  console.log(`API слушает порт ${PORT}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
