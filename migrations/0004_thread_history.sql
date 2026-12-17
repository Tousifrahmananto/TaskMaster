-- Copy each person's earlier shifts into their attendance thread once.
ALTER TABLE members ADD COLUMN history_posted INTEGER NOT NULL DEFAULT 0;
