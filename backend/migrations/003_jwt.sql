-- Токены теперь JWT: сервер не хранит сессии.
-- Отзыв токенов (например, при смене пароля администратора) делает номер версии: он зашит в токен,
-- и токен с устаревшей версией перестаёт приниматься.
DROP TABLE sessions;
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
