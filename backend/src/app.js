import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { createHash, timingSafeEqual } from 'node:crypto';
import { validateResult, validateOwnerToken, parsePage } from './validate.js';

export const PER_PAGE = 20;

const sha256 = text => createHash('sha256').update(text).digest('hex');

function sameSecret(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const limiter = (limit, windowMs) => rateLimit({
  windowMs,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много запросов, попробуйте позже' }
});

export function createApp({ pool, allowedOrigins, adminToken }) {
  const app = express();
  // Railway добавляет в X-Forwarded-For два адреса: «клиент, edge-прокси» (edge меняется от запроса к запросу),
  // а сокет — внутренний адрес. Доверяем двум прокси: тогда req.ip — настоящий клиент, и подделать его
  // добавлением своего X-Forwarded-For нельзя. С 1 прокси лимиты считались бы по случайному edge-адресу.
  app.set('trust proxy', 2);
  app.disable('x-powered-by');

  app.use(cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-Owner-Token', 'X-Admin-Token'],
    maxAge: 86400
  }));

  const readLimit = limiter(120, 60_000);
  const writeLimit = limiter(10, 60_000);
  const dailyLimit = limiter(100, 24 * 60 * 60_000);

  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch (error) {
      console.error('health check failed:', error.message);
      res.status(503).json({ ok: false });
    }
  });

  // список для всех посетителей, новые первыми; mine=true у записей текущего устройства
  app.get('/api/results', readLimit, async (req, res, next) => {
    try {
      const token = req.get('x-owner-token');
      const mine = validateOwnerToken(token) ? sha256(token) : '';

      const { rows: [{ total }] } = await pool.query('SELECT count(*)::int AS total FROM results');
      const pages = Math.max(1, Math.ceil(total / PER_PAGE));
      const page = Math.min(parsePage(req.query.page), pages);

      const { rows } = await pool.query(
        `SELECT id::text AS id, name, value, comment, created_at, (owner_hash = $3) AS mine
           FROM results ORDER BY results.id DESC LIMIT $1 OFFSET $2`,
        [PER_PAGE, (page - 1) * PER_PAGE, mine]
      );

      res.set('Cache-Control', 'no-store');
      res.json({
        items: rows.map(r => ({
          id: r.id,
          name: r.name,
          value: r.value,
          comment: r.comment,
          createdAt: r.created_at,
          mine: r.mine
        })),
        page,
        pages,
        total
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/results', writeLimit, dailyLimit, express.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const token = req.get('x-owner-token');
      if (!validateOwnerToken(token)) {
        return res.status(400).json({ error: 'Нужен заголовок X-Owner-Token (16–128 символов: буквы, цифры, - и _)' });
      }
      const checked = validateResult(req.body);
      if (!checked.ok) return res.status(400).json({ error: checked.error });

      const { name, value, comment } = checked.value;
      const { rows: [row] } = await pool.query(
        `INSERT INTO results (name, value, comment, owner_hash)
         VALUES ($1, $2, $3, $4) RETURNING id::text AS id, created_at`,
        [name, value, comment, sha256(token)]
      );
      res.status(201).json({ id: row.id, name, value, comment, createdAt: row.created_at, mine: true });
    } catch (error) {
      next(error);
    }
  });

  // удалить может автор (по секрету устройства) или администратор (по ADMIN_TOKEN)
  app.delete('/api/results/:id', writeLimit, async (req, res, next) => {
    try {
      if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Запись не найдена' });

      const admin = req.get('x-admin-token');
      const isAdmin = Boolean(adminToken) && typeof admin === 'string' && sameSecret(admin, adminToken);

      let result;
      if (isAdmin) {
        result = await pool.query('DELETE FROM results WHERE id = $1', [req.params.id]);
      } else {
        const token = req.get('x-owner-token');
        if (!validateOwnerToken(token)) return res.status(403).json({ error: 'Нет прав на удаление' });
        result = await pool.query('DELETE FROM results WHERE id = $1 AND owner_hash = $2', [req.params.id, sha256(token)]);
      }

      // чужая и несуществующая запись неотличимы: ответ не раскрывает, что есть в базе
      if (result.rowCount === 0) return res.status(404).json({ error: 'Запись не найдена' });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  app.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON' });
    console.error(error);
    res.status(500).json({ error: 'Внутренняя ошибка' });
  });

  return app;
}
