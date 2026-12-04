-- اجرا با:  npx wrangler d1 execute bot-db --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
    user_id     INTEGER PRIMARY KEY,
    first_name  TEXT,
    last_name   TEXT,
    username    TEXT,
    bio         TEXT DEFAULT '',
    label       TEXT DEFAULT '',
    msg_count   INTEGER DEFAULT 0,
    is_blocked  INTEGER DEFAULT 0,
    first_seen  TEXT,
    last_seen   TEXT
);

CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER,
    direction   TEXT,   -- 'in' | 'out'
    content     TEXT,
    timestamp   TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
