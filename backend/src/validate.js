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

// секрет устройства: 16–128 символов из безопасного набора
export function validateOwnerToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(token);
}

// номер страницы: положительное целое, иначе 1
export function parsePage(raw) {
  const page = Number.parseInt(raw, 10);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}
