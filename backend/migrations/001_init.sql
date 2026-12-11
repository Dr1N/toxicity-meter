-- Общая история результатов. Ограничения дублируют проверки API:
-- даже при ошибке в коде в таблицу не попадут некорректные данные.
CREATE TABLE results (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       TEXT        NOT NULL DEFAULT ''
             CHECK (name = '' OR char_length(name) BETWEEN 3 AND 16),
  value      SMALLINT    NOT NULL CHECK (value BETWEEN 0 AND 100),
  comment    TEXT        NOT NULL DEFAULT '' CHECK (char_length(comment) <= 200),
  -- SHA-256 от секрета устройства: по нему автор может удалить свою запись
  owner_hash CHAR(64)    NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
