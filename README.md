# Toxicity meter

Индикатор токсичности в виде манометра (canvas): уровень, имя, комментарий, экспорт в PNG, история сохранённых результатов.
Две независимые реализации:

| Папка | Что это | Где работает |
|---|---|---|
| `docs/` | Автономная версия: один HTML-файл, история в `localStorage` браузера | GitHub Pages: https://dr1n.github.io/toxicity-meter/ |
| `frontend/` + `backend/` | Версия с **общей историей** для всех посетителей | Railway (проект `toxicity-meter`: frontend, backend, Postgres) |

## backend (Node.js + Express + Postgres)
- `GET /api/results?page=N` — история, новые первыми, по 20 на странице
- `POST /api/results` — `{name?, value, comment?}`, заголовок `X-Owner-Token`
- `DELETE /api/results/:id` — автор (`X-Owner-Token`) или администратор (`X-Admin-Token`)
- Проверки данных и в коде (`src/validate.js`), и в базе (`migrations/001_init.sql`); лимиты частоты; CORS только для адреса фронтенда.

Переменные окружения: `DATABASE_URL`, `FRONTEND_ORIGIN`, `ADMIN_TOKEN` (≥16 символов, необязательно), `PORT`.
Тесты: `cd backend && npm test`.

## frontend
Статическая страница и маленький сервер без зависимостей (`server.js`). Адрес API берётся из переменной `API_URL`.

## Деплой на Railway
```
railway up ./backend  --path-as-root --service backend
railway up ./frontend --path-as-root --service frontend
```
Секреты (`.env`) хранятся только локально и в переменных Railway, в git не попадают.
