# Toxicity meter

Индикатор токсичности в виде манометра (canvas): уровень, имя, комментарий, экспорт в PNG, история сохранённых результатов.
Две независимые реализации:

| Папка | Что это | Где работает |
|---|---|---|
| `docs/` | Автономная версия: один HTML-файл, история в `localStorage` браузера | GitHub Pages: https://dr1n.github.io/toxicity-meter/ |
| `frontend/` + `backend/` | Версия с аккаунтами и **общей историей** | Railway (проект `toxicity-meter`: frontend, backend, Postgres) |

## Как работает версия с аккаунтами
- **Без входа** всё как в автономной версии: результаты и история хранятся только в этом браузере.
- **Вход и регистрация** — в модальном окне (email, пароль, при регистрации повтор пароля). После входа браузер хранит JWT
  (`localStorage`, срок 7 дней), в шапке показана почта.
- **Вошедший пользователь** сохраняет результаты на сервер и видит общую историю всех пользователей:
  имя, введённое автором, и под ним в скобках его почта. Фильтры по логину и по имени с подсказками от 3 символов.
- **Администратор** (учётная запись из `ADMIN_EMAIL` / `ADMIN_PASSWORD`) правит и удаляет любые записи, автор удаляет свои.

## backend (Node.js + Express + Postgres)
Все маршруты, кроме `/health`, `/api/auth/register` и `/api/auth/login`, требуют `Authorization: Bearer <JWT>`.

| Маршрут | Назначение |
|---|---|
| `POST /api/auth/register` | `{email, password, passwordConfirm}` → `{token, expiresAt, user}` |
| `POST /api/auth/login` | `{email, password}` → `{token, expiresAt, user}` |
| `GET /api/auth/me` | текущий пользователь |
| `GET /api/results?page=N&email=…&name=…` | общая история, новые первыми, по 20 на странице; фильтры — от 3 символов, по части значения |
| `GET /api/results/suggest?field=email\|name&q=…` | подсказки для фильтров (до 10) |
| `POST /api/results` | `{name?, value, comment?}` — запись привязывается к пользователю |
| `PUT /api/results/:id` | правка записи, только администратор |
| `DELETE /api/results/:id` | автор или администратор |

Безопасность: пароли — scrypt; JWT HS256 с фиксированным заголовком, срок 7 дней, в токене только `sub` и версия `ver`
(роль читается из базы, смена пароля администратора отзывает его токены); проверки данных и в коде (`src/validate.js`),
и в базе (`migrations/`); лимиты частоты и блокировка подбора пароля; CORS только для адреса фронтенда.

Переменные окружения backend:

| Переменная | Значение |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (ссылка на сервис Postgres) |
| `FRONTEND_ORIGIN` | `https://${{frontend.RAILWAY_PUBLIC_DOMAIN}}` (ссылка на сервис frontend) |
| `JWT_SECRET` | секрет подписи JWT, от 32 символов; без него сервис не запускается |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | учётная запись администратора, создаётся и синхронизируется при запуске (в базе только хэш) |

## frontend
Статическая страница и маленький сервер без зависимостей (`server.js`).
Переменная `API_URL` = `https://${{backend.RAILWAY_PUBLIC_DOMAIN}}` (ссылка на сервис backend).

## Деплой на Railway
```
railway up ./backend  --path-as-root --service backend
railway up ./frontend --path-as-root --service frontend
```
Секреты (`backend/.env`) хранятся только локально и в переменных Railway, в git не попадают.
