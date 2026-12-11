import test from 'node:test';
import assert from 'node:assert/strict';
import { validateResult, validateOwnerToken, parsePage } from '../src/validate.js';

const ok = body => validateResult(body);

test('валидная запись проходит, пробелы по краям обрезаются', () => {
  const r = ok({ name: '  Иван ', value: 42, comment: ' привет ' });
  assert.deepEqual(r, { ok: true, value: { name: 'Иван', value: 42, comment: 'привет' } });
});

test('имя и комментарий необязательны', () => {
  assert.deepEqual(ok({ value: 0 }).value, { name: '', value: 0, comment: '' });
  assert.equal(ok({ value: 100, name: '' }).ok, true);
});

test('уровень: только целые 0–100', () => {
  for (const value of [-1, 101, 1.5, '50', null, undefined, NaN, Infinity]) {
    assert.equal(ok({ value }).ok, false, String(value));
  }
  assert.equal(ok({ value: 0 }).ok, true);
  assert.equal(ok({ value: 100 }).ok, true);
});

test('имя: 3–16 символов, считаются символы, а не байты', () => {
  assert.equal(ok({ value: 1, name: 'ab' }).ok, false);
  assert.equal(ok({ value: 1, name: 'abc' }).ok, true);
  assert.equal(ok({ value: 1, name: 'a'.repeat(16) }).ok, true);
  assert.equal(ok({ value: 1, name: 'a'.repeat(17) }).ok, false);
  assert.equal(ok({ value: 1, name: 'Андрей Иванов-Зо' }).ok, true);   // 16 символов
  assert.equal(ok({ value: 1, name: '😀😀😀' }).ok, true);              // 3 символа, 6 UTF-16 единиц
});

test('имя: строка без управляющих символов и переводов строк', () => {
  assert.equal(ok({ value: 1, name: 123 }).ok, false);
  assert.equal(ok({ value: 1, name: 'ab\ncd' }).ok, false);
  assert.equal(ok({ value: 1, name: 'ab\u0000cd' }).ok, false);
});

test('комментарий: до 200 символов, переводы строк разрешены', () => {
  assert.equal(ok({ value: 1, comment: 'x'.repeat(200) }).ok, true);
  assert.equal(ok({ value: 1, comment: 'x'.repeat(201) }).ok, false);
  assert.equal(ok({ value: 1, comment: 'строка 1\nстрока 2' }).ok, true);
  assert.equal(ok({ value: 1, comment: 'a\u0007b' }).ok, false);
  assert.equal(ok({ value: 1, comment: 5 }).ok, false);
});

test('тело запроса должно быть объектом', () => {
  for (const body of [null, undefined, 'x', 5, []]) assert.equal(ok(body).ok, false);
});

test('токен устройства', () => {
  assert.equal(validateOwnerToken('a'.repeat(16)), true);
  assert.equal(validateOwnerToken('a'.repeat(15)), false);
  assert.equal(validateOwnerToken('a'.repeat(129)), false);
  assert.equal(validateOwnerToken('abcdefghijklmnop qr'), false);
  assert.equal(validateOwnerToken(undefined), false);
});

test('номер страницы', () => {
  assert.equal(parsePage('3'), 3);
  for (const raw of [undefined, '0', '-2', 'abc', '1e9999', '9'.repeat(30)]) assert.equal(parsePage(raw), 1, String(raw));
});
