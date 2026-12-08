CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  start_at TEXT NOT NULL,   -- UTC ISO
  end_at TEXT,              -- NULL while on shift
  minutes INTEGER,          -- worked, breaks excluded
  break_start TEXT,         -- set while on break
  break_minutes INTEGER NOT NULL DEFAULT 0,
  auto_closed INTEGER NOT NULL DEFAULT 0
);
-- At most one open shift per user, even if /login races.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_shift ON shifts(user_id) WHERE end_at IS NULL;

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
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

CREATE TABLE IF NOT EXISTS github_users (
  discord_id TEXT PRIMARY KEY,
  github_login TEXT NOT NULL UNIQUE COLLATE NOCASE
);
