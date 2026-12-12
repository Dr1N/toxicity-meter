// Проверка входных данных. Не зависит от Express и базы, поэтому легко тестируется.

export const NAME_MIN = 3;
export const NAME_MAX = 16;
export const COMMENT_MAX = 200;

// длина в символах, а не в UTF-16 единицах: эмодзи и редкие буквы считаются за один
const length = text => [...text].length;

// управляющие символы (кроме перевода строки и табуляции в комментарии) не нужны
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** @returns {{ok: true, value: {name: string, value: number, comment: string}} | {ok: false, error: string}} */
export function validateResult(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Тело запроса должно быть JSON-объектом' };
  }

  const { value } = body;
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    return { ok: false, error: 'value: целое число от 0 до 100' };
  }

  const name = body.name === undefined ? '' : body.name;
  if (typeof name !== 'string') return { ok: false, error: 'name: строка' };
  const cleanName = name.trim();
  if (cleanName !== '' && (length(cleanName) < NAME_MIN || length(cleanName) > NAME_MAX)) {
    return { ok: false, error: `name: пусто или от ${NAME_MIN} до ${NAME_MAX} символов` };
  }
  if (CONTROL.test(cleanName) || /[\r\n\t]/.test(cleanName)) {
    return { ok: false, error: 'name: недопустимые символы' };
  }

  const comment = body.comment === undefined ? '' : body.comment;
  if (typeof comment !== 'string') return { ok: false, error: 'comment: строка' };
  const cleanComment = comment.trim();
  if (length(cleanComment) > COMMENT_MAX) {
    return { ok: false, error: `comment: не длиннее ${COMMENT_MAX} символов` };
  }
  if (CONTROL.test(cleanComment)) return { ok: false, error: 'comment: недопустимые символы' };

  return { ok: true, value: { name: cleanName, value, comment: cleanComment } };
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;   // верхняя граница защищает от дорогого хэширования огромных строк

// email приводится к нижнему регистру: «A@x.com» и «a@x.com» — один пользователь
export function validateEmail(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'email: строка' };
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) {
    return { ok: false, error: 'email: введите корректный адрес' };
  }
  return { ok: true, value: email };
}

export function validatePassword(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'password: строка' };
  const size = length(raw);
  if (size < PASSWORD_MIN || size > PASSWORD_MAX) {
    return { ok: false, error: `Пароль: от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов` };
  }
  return { ok: true, value: raw };
}

export const FILTER_MIN = 3;
export const FILTER_MAX = 64;

// фильтр истории и подсказок: пусто — фильтра нет, иначе от 3 символов
export function validateFilter(raw, label) {
  if (raw === undefined || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, error: `${label}: строка` };
  const value = raw.trim();
  if (value === '') return { ok: true, value: null };
  if (length(value) < FILTER_MIN) return { ok: false, error: `${label}: не короче ${FILTER_MIN} символов` };
  if (length(value) > FILTER_MAX) return { ok: false, error: `${label}: не длиннее ${FILTER_MAX} символов` };
  return { ok: true, value };
}

// значение для ILIKE: спецсимволы шаблона (% _ \) ищутся как обычные символы
export const likePattern = text => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

// номер страницы: положительное целое, иначе 1
export function parsePage(raw) {
  const page = Number.parseInt(raw, 10);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}
