-- For databases created before attendance threads and the dashboard (schema.sql already has these).
ALTER TABLE guilds ADD COLUMN attendance_channel_id TEXT;
ALTER TABLE guilds ADD COLUMN dash_key TEXT;
CREATE TABLE IF NOT EXISTS members (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  thread_id TEXT,
  PRIMARY KEY (guild_id, user_id)
);
