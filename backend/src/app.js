import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import {
  validateResult, validateEmail, validatePassword, validateFilter, likePattern, parsePage
} from './validate.js';
import {
  hashPassword, verifyPassword, DUMMY_HASH, signToken, verifyToken, BEARER_PATTERN
} from './auth.js';

export const PER_PAGE = 20;
const SUGGEST_LIMIT = 10;

const DEFAULT_LIMITS = {
  global: 300,          // любых запросов к API в минуту с одного адреса
  read: 120,            // чтение истории и подсказок в минуту
  write: 10,            // изменения записей в минуту
  daily: 100,           // новых записей в сутки
  auth: 10,             // попыток входа или регистрации за 15 минут с одного адреса
  registerDaily: 10,    // регистраций в сутки с одного адреса
  loginFailures: 10     // неудачных входов подряд в один аккаунт за 15 минут (с любых адресов)
};

const FAILURE_WINDOW_MS = 15 * 60_000;

const limiter = (limit, windowMs, extra = {}) => rateLimit({
  windowMs,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много запросов, попробуйте позже' },
  ...extra
});

const toItem = row => ({
  id: row.id,
  name: row.name,
  value: row.value,
  comment: row.comment,
  createdAt: row.created_at,
  author: row.author ?? null,   // email автора: историю видят только вошедшие пользователи
  mine: Boolean(row.mine)
});

export function createApp({ pool, allowedOrigins, jwtSecret, limits = {} }) {
  if (typeof jwtSecret !== 'string' || jwtSecret.length < 32) throw new Error('jwtSecret: не короче 32 символов');

  const L = { ...DEFAULT_LIMITS, ...limits };
  const app = express();

  // Запрос идёт через edge Railway и прокси frontend: X-Forwarded-For «клиент, edge», сокет — frontend.
  // Edge меняется от запроса к запросу, поэтому доверяем трём звеньям (frontend, edge и его адрес в цепочке):
  // тогда req.ip — настоящий клиент, и подделать его своим X-Forwarded-For нельзя.
  app.set('trust proxy', 3);
  app.disable('x-powered-by');

  app.use(cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400
  }));

  const adminSkips = { skip: req => req.user?.role === 'admin' };   // администратора лимиты записи не ограничивают
  const readLimit = limiter(L.read, 60_000);
  const writeLimit = limiter(L.write, 60_000, adminSkips);
  const dailyLimit = limiter(L.daily, 24 * 60 * 60_000, adminSkips);
  const authLimit = limiter(L.auth, FAILURE_WINDOW_MS);
  const registerDailyLimit = limiter(L.registerDaily, 24 * 60 * 60_000);

  // ---------- аутентификация ----------

  // JWT из заголовка «Authorization: Bearer …» превращается в req.user. Подпись и срок проверяются по токену,
  // а существование пользователя, его роль и версия токенов — по базе: так отозванные токены не работают.
  async function authenticate(req, res, next) {
    req.user = null;
    const match = (req.get('authorization') || '').match(BEARER_PATTERN);
    const claims = match ? verifyToken(match[1], jwtSecret) : null;
    if (!claims) return next();
    try {
      const { rows: [user] } = await pool.query(
        'SELECT id::text AS id, email, role, token_version FROM users WHERE id = $1',
        [claims.sub]
      );
      req.user = user && user.token_version === claims.ver ? user : null;
      next();
    } catch (error) {
      next(error);
    }
  }

  const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Нужно войти' }));

  const publicUser = user => ({ id: user.id, email: user.email, role: user.role });
  const issueToken = user => signToken({ sub: user.id, ver: user.token_version }, jwtSecret);

  // неудачные входы по аккаунту: защита от подбора пароля с разных адресов
  const failures = new Map();
  const isLocked = email => {
    const entry = failures.get(email);
    if (!entry || entry.resetAt < Date.now()) return false;
    return entry.count >= L.loginFailures;
  };
  const noteFailure = email => {
    const now = Date.now();
    if (failures.size > 10_000) for (const [key, value] of failures) if (value.resetAt < now) failures.delete(key);
    const entry = failures.get(email);
    if (!entry || entry.resetAt < now) failures.set(email, { count: 1, resetAt: now + FAILURE_WINDOW_MS });
    else entry.count += 1;
  };

  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch (error) {
      console.error('health check failed:', error.message);
      res.status(503).json({ ok: false });
    }
  });

  app.use('/api', limiter(L.global, 60_000), authenticate);

  app.post('/api/auth/register', authLimit, registerDailyLimit, express.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const email = validateEmail(req.body?.email);
      if (!email.ok) return res.status(400).json({ error: email.error });
      const password = validatePassword(req.body?.password);
      if (!password.ok) return res.status(400).json({ error: password.error });
      if (req.body?.passwordConfirm !== password.value) return res.status(400).json({ error: 'Пароли не совпадают' });

      let user;
      try {
        ({ rows: [user] } = await pool.query(
          'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id::text AS id, email, role, token_version',
          [email.value, await hashPassword(password.value)]
        ));
      } catch (error) {
        if (error.code === '23505') return res.status(409).json({ error: 'Этот email уже зарегистрирован' });
        throw error;
      }
      res.status(201).json({ ...issueToken(user), user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/login', authLimit, express.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const email = validateEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      // одинаковый ответ на любые ошибки: по нему нельзя понять, существует ли такой email
      const reject = () => res.status(401).json({ error: 'Неверный email или пароль' });
      if (!email.ok || password.length === 0 || password.length > 1024) return reject();

      if (isLocked(email.value)) {
        return res.status(429).json({ error: 'Слишком много неудачных попыток входа, попробуйте через 15 минут' });
      }

      const { rows: [user] } = await pool.query(
        'SELECT id::text AS id, email, role, token_version, password_hash FROM users WHERE email = $1',
        [email.value]
      );
      // для несуществующего email проверяется фиктивный хэш: время ответа не выдаёт, есть ли такой пользователь
      const valid = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
      if (!user || !valid) {
        noteFailure(email.value);
        return reject();
      }

      failures.delete(email.value);
      res.json({ ...issueToken(user), user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/auth/me', requireUser, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ user: publicUser(req.user) });
  });

  // ---------- история (только для вошедших пользователей) ----------

  // Условия фильтров: логин (email автора) и имя, введённое в записи. Поиск по части строки без учёта регистра.
  function historyFilters(query, userId) {
    const email = validateFilter(query.email, 'Логин');
    if (!email.ok) return email;
    const name = validateFilter(query.name, 'Имя');
    if (!name.ok) return name;

    const conditions = [];
    const params = [];
    if (email.value) {
      params.push(likePattern(email.value));
      conditions.push(`u.email ILIKE $${params.length} ESCAPE '\\'`);
    }
    if (name.value) {
      params.push(likePattern(name.value));
      conditions.push(`r.name ILIKE $${params.length} ESCAPE '\\'`);
    }
    // быстрый фильтр «только мои»
    if (query.mine === '1') {
      params.push(userId);
      conditions.push(`r.user_id = $${params.length}::bigint`);
    }
    return { ok: true, where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
  }

  const STATS_PERIODS = new Set(['7', '30', '90', 'all']);
  function validTimeZone(zone) {
    if (typeof zone !== 'string' || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(zone) || !zone.includes('/')) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }

  // Подсказки для фильтров: значения, содержащие введённый текст (от 3 символов), самые частые первыми.
  app.get('/api/results/suggest', requireUser, readLimit, async (req, res, next) => {
    try {
      const field = req.query.field;
      if (field !== 'email' && field !== 'name') return res.status(400).json({ error: 'field: email или name' });
      const q = validateFilter(req.query.q, 'Запрос');
      if (!q.ok) return res.status(400).json({ error: q.error });
      if (!q.value) return res.json({ values: [] });

      const column = field === 'email' ? 'u.email' : 'r.name';
      const { rows } = await pool.query(
        `SELECT ${column} AS value, count(*) AS uses
           FROM results r LEFT JOIN users u ON u.id = r.user_id
          WHERE ${column} <> '' AND ${column} ILIKE $1 ESCAPE '\\'
          GROUP BY ${column}
          ORDER BY uses DESC, value
          LIMIT ${SUGGEST_LIMIT}`,
        [likePattern(q.value)]
      );
      res.set('Cache-Control', 'no-store');
      res.json({ values: rows.map(row => row.value) });
    } catch (error) {
      next(error);
    }
  });

  // График: медиана уровня по интервалам времени, общая или отдельно по логинам. Фильтры те же, что у списка.
  app.get('/api/results/stats', requireUser, readLimit, async (req, res, next) => {
    try {
      const filters = historyFilters(req.query, req.user.id);
      if (!filters.ok) return res.status(400).json({ error: filters.error });

      const period = String(req.query.period ?? '30');
      if (!STATS_PERIODS.has(period)) return res.status(400).json({ error: 'period: 7, 30, 90 или all' });
      const byLogin = req.query.group === 'login';
      const zone = validTimeZone(req.query.tz) ? req.query.tz : 'UTC';   // дни считаются по часам пользователя

      const params = [...filters.params];
      let where = filters.where;
      if (period !== 'all') {
        params.push(Number(period));
        where += `${where ? ' AND' : 'WHERE'} r.created_at >= now() - make_interval(days => $${params.length}::int)`;
      }
      const from = `FROM results r LEFT JOIN users u ON u.id = r.user_id ${where}`;

      let bucket = period === '90' ? 'week' : 'day';
      if (period === 'all') {
        const { rows: [{ days }] } = await pool.query(
          `SELECT coalesce(extract(epoch FROM now() - min(r.created_at)) / 86400, 0)::int AS days ${from}`, params
        );
        bucket = days <= 60 ? 'day' : days <= 400 ? 'week' : 'month';
      }

      params.push(zone, bucket);
      const login = byLogin ? "coalesce(u.email, '')" : "''";
      const { rows } = await pool.query(
        `SELECT ${login} AS login,
                to_char(date_trunc($${params.length}, r.created_at AT TIME ZONE $${params.length - 1}), 'YYYY-MM-DD') AS t,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY r.value) AS median,
                min(r.value)::int AS min, max(r.value)::int AS max, count(*)::int AS count
           ${from}
          GROUP BY 1, 2
          ORDER BY 2, 1`,
        params
      );
      res.set('Cache-Control', 'no-store');
      res.json({ bucket, points: rows });
    } catch (error) {
      next(error);
    }
  });

  // новые первыми; mine=true у записей вошедшего пользователя; author — email автора
  app.get('/api/results', requireUser, readLimit, async (req, res, next) => {
    try {
      const filters = historyFilters(req.query, req.user.id);
      if (!filters.ok) return res.status(400).json({ error: filters.error });

      const { rows: [{ total }] } = await pool.query(
        `SELECT count(*)::int AS total FROM results r LEFT JOIN users u ON u.id = r.user_id ${filters.where}`,
        filters.params
      );
      const pages = Math.max(1, Math.ceil(total / PER_PAGE));
      const page = Math.min(parsePage(req.query.page), pages);

      const n = filters.params.length;
      // ORDER BY r.id: голый «id» совпал бы с выходным столбцом id::text и сортировал бы строки («9» > «22»)
      const { rows } = await pool.query(
        `SELECT r.id::text AS id, r.name, r.value, r.comment, r.created_at, u.email AS author,
                (r.user_id = $${n + 3}::bigint) AS mine
           FROM results r LEFT JOIN users u ON u.id = r.user_id
           ${filters.where}
          ORDER BY r.id DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...filters.params, PER_PAGE, (page - 1) * PER_PAGE, req.user.id]
      );

      res.set('Cache-Control', 'no-store');
      res.json({ items: rows.map(toItem), page, pages, total });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/results', requireUser, writeLimit, dailyLimit, express.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const checked = validateResult(req.body);
      if (!checked.ok) return res.status(400).json({ error: checked.error });

      const { name, value, comment } = checked.value;
      const { rows: [row] } = await pool.query(
        `INSERT INTO results (name, value, comment, user_id)
         VALUES ($1, $2, $3, $4) RETURNING id::text AS id, created_at`,
        [name, value, comment, req.user.id]
      );
      res.status(201).json(toItem({ id: row.id, name, value, comment, created_at: row.created_at, author: req.user.email, mine: true }));
    } catch (error) {
      next(error);
    }
  });

  // редактировать записи может только администратор
  app.put('/api/results/:id', requireUser, writeLimit, express.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      if (req.user.role !== 'admin') return res.status(403).json({ error: 'Редактировать записи может только администратор' });
      if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Запись не найдена' });

      const checked = validateResult(req.body);
      if (!checked.ok) return res.status(400).json({ error: checked.error });

      const { name, value, comment } = checked.value;
      const { rows: [row] } = await pool.query(
        `UPDATE results SET name = $2, value = $3, comment = $4 WHERE id = $1
         RETURNING id::text AS id, name, value, comment, created_at,
                   (SELECT email FROM users WHERE users.id = results.user_id) AS author,
                   (user_id = $5::bigint) AS mine`,
        [req.params.id, name, value, comment, req.user.id]
      );
      if (!row) return res.status(404).json({ error: 'Запись не найдена' });
      res.json(toItem(row));
    } catch (error) {
      next(error);
    }
  });

  // удалить может автор записи или администратор
  app.delete('/api/results/:id', requireUser, writeLimit, async (req, res, next) => {
    try {
      if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'Запись не найдена' });

      const result = req.user.role === 'admin'
        ? await pool.query('DELETE FROM results WHERE id = $1', [req.params.id])
        : await pool.query('DELETE FROM results WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);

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
