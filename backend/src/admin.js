import { hashPassword, verifyPassword } from './auth.js';

// Приводит учётную запись администратора в соответствие с ADMIN_EMAIL / ADMIN_PASSWORD при каждом запуске.
// В базе хранится только хэш. Сменить пароль — изменить переменную и перезапустить сервис;
// после смены версия токенов пользователя растёт, и все выданные ему JWT перестают приниматься.
// Если переменных нет, ничего не меняется.
export async function ensureAdmin(pool, email, password) {
  if (!email || !password) return 'skipped';

  const { rows: [user] } = await pool.query('SELECT id, password_hash, role FROM users WHERE email = $1', [email]);

  if (!user) {
    await pool.query("INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin')", [email, await hashPassword(password)]);
    return 'created';
  }

  let changed = false;
  if (user.role !== 'admin') {
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);
    changed = true;
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    await pool.query('UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1', [user.id, await hashPassword(password)]);
    changed = true;
  }
  return changed ? 'updated' : 'unchanged';
}
