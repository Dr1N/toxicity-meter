// Пароли и JWT. Только стандартная библиотека Node.
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

// ---------- пароли ----------

// параметры scrypt лежат в самой строке хэша, поэтому их можно усилить позже, не ломая старые пароли
const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, key] = parts;
  const expected = Buffer.from(key, 'base64');
  try {
    const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// хэш для несуществующего email: вход выполняет ту же работу, и по времени ответа нельзя понять, есть ли такой email
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

// ---------- JWT (HS256) ----------

const ISSUER = 'toxicity-meter';
export const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;   // токен живёт 7 дней

// заголовок единственный и фиксированный: токены с другим алгоритмом (в том числе «none») отклоняются
const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

const sign = (data, secret) => createHmac('sha256', secret).update(data).digest('base64url');

// claims: sub — id пользователя, ver — версия токенов пользователя. Роль в токен не кладётся:
// она читается из базы при каждом запросе, поэтому смена роли действует сразу.
export function signToken(claims, secret, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const exp = iat + TOKEN_TTL_SECONDS;
  const payload = Buffer.from(JSON.stringify({ iss: ISSUER, ...claims, iat, exp })).toString('base64url');
  const data = `${HEADER}.${payload}`;
  return { token: `${data}.${sign(data, secret)}`, expiresAt: new Date(exp * 1000) };
}

/** @returns {{sub: string, ver: number, exp: number} | null} */
export function verifyToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (header !== HEADER) return null;

  const expected = Buffer.from(sign(`${header}.${payload}`, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!claims || claims.iss !== ISSUER) return null;
  if (typeof claims.sub !== 'string' || !/^\d{1,18}$/.test(claims.sub)) return null;
  if (!Number.isInteger(claims.ver)) return null;
  if (!Number.isInteger(claims.exp) || claims.exp * 1000 <= now) return null;
  return claims;
}

export const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
