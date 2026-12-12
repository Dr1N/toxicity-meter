import { createApp } from './app.js';
import { createPool, migrate } from './db.js';
import { ensureAdmin } from './admin.js';
import { validateEmail, validatePassword } from './validate.js';

const {
  DATABASE_URL, JWT_SECRET = '', FRONTEND_ORIGIN = '', ADMIN_EMAIL = '', ADMIN_PASSWORD = '', PORT = '3000'
} = process.env;

if (!DATABASE_URL) {
  console.error('DATABASE_URL не задан');
  process.exit(1);
}
// секрет подписи JWT: без него любой мог бы выпустить токен, поэтому сервис без секрета не запускается
if (JWT_SECRET.length < 32) {
  console.error('JWT_SECRET не задан или короче 32 символов');
  process.exit(1);
}

// адреса фронтенда через запятую; без слэша в конце, как их отправляет браузер
const allowedOrigins = FRONTEND_ORIGIN.split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
if (allowedOrigins.length === 0) console.warn('FRONTEND_ORIGIN не задан: браузеры не смогут обращаться к API');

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

// учётная запись администратора создаётся до запуска API: никто не успеет занять этот email
if (ADMIN_EMAIL || ADMIN_PASSWORD) {
  const email = validateEmail(ADMIN_EMAIL);
  const password = validatePassword(ADMIN_PASSWORD);
  if (!email.ok || !password.ok) {
    console.error(`ADMIN_EMAIL / ADMIN_PASSWORD заданы неверно: ${email.ok ? password.error : email.error}`);
    process.exit(1);
  }
  console.log(`администратор ${email.value}: ${await ensureAdmin(pool, email.value, password.value)}`);
} else {
  console.warn('ADMIN_EMAIL / ADMIN_PASSWORD не заданы: администратор не создаётся и не обновляется');
}

const server = createApp({ pool, allowedOrigins, jwtSecret: JWT_SECRET }).listen(Number(PORT), '0.0.0.0', () => {
  console.log(`API слушает порт ${PORT}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
