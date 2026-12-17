CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  start_at TEXT NOT NULL,   -- UTC ISO
  end_at TEXT,              -- NULL while on shift
  minutes INTEGER,          -- worked, breaks excluded
  break_start TEXT,         -- set while on break
  break_minutes INTEGER NOT NULL DEFAULT 0,
  auto_closed INTEGER NOT NULL DEFAULT 0
);
-- At most one open shift per user per server, even if /login races.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_shift ON shifts(guild_id, user_id) WHERE end_at IS NULL;

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  num INTEGER NOT NULL,     -- shown as #num, counts from 1 in each server
  assignee_id TEXT NOT NULL,
  assigner_id TEXT NOT NULL,
  description TEXT NOT NULL,
  deadline TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | submitted | changes_requested | approved
  submission_note TEXT,
  submitted_at TEXT,
  reviewer_id TEXT,
  review_note TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  message_id TEXT,
  pr_url TEXT,
  reminded_24h INTEGER NOT NULL DEFAULT 0,
  reminded_overdue INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS task_num ON tasks(guild_id, num);

CREATE TABLE IF NOT EXISTS github_users (
  discord_id TEXT PRIMARY KEY,
  github_login TEXT NOT NULL UNIQUE COLLATE NOCASE
);

-- One row per Discord server, written by /setup.
CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  tasks_channel_id TEXT,
  feed_channel_id TEXT,
  lead_role_id TEXT,
  repos TEXT NOT NULL DEFAULT '',  -- "org/a,org/b"
  tz_offset TEXT,                  -- NULL = bot default
  shift_end TEXT,
  grace_min INTEGER,
  webhook_secret TEXT NOT NULL,
  gh_token_enc TEXT,               -- AES-GCM with ENCRYPTION_KEY
  attendance_channel_id TEXT,      -- each member's login/logoff goes to their own thread here
  dash_key TEXT                    -- secret in the /dashboard link
);

-- Display names for timesheets, and each member's attendance thread.
CREATE TABLE IF NOT EXISTS members (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  thread_id TEXT,
  history_posted INTEGER NOT NULL DEFAULT 0, -- earlier shifts copied into the thread
  PRIMARY KEY (guild_id, user_id)
);
