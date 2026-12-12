-- Пользователи, сессии и привязка истории к пользователю.

CREATE TABLE users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT        NOT NULL UNIQUE CHECK (email = lower(email) AND char_length(email) <= 254),
  -- scrypt: сам пароль нигде не хранится
  password_hash TEXT        NOT NULL,
  role          TEXT        NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Токен выдаётся при входе; в базе только его SHA-256, поэтому утечка базы не раскрывает рабочие токены.
CREATE TABLE sessions (
  token_hash CHAR(64)    PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- Записи привязываются к пользователю. Столбец допускает NULL только ради записей, созданных до появления
-- учётных записей: их автора установить нельзя, удалить такую запись может только администратор.
ALTER TABLE results
  DROP COLUMN owner_hash,
  ADD COLUMN user_id BIGINT REFERENCES users (id) ON DELETE CASCADE;
CREATE INDEX results_user_idx ON results (user_id);
