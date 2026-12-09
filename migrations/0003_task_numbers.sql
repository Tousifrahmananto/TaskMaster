-- Task numbers per server instead of one count shared by every server.
ALTER TABLE tasks ADD COLUMN num INTEGER;
UPDATE tasks SET num = (SELECT COUNT(*) FROM tasks t2 WHERE t2.guild_id = tasks.guild_id AND t2.id <= tasks.id);
CREATE UNIQUE INDEX IF NOT EXISTS task_num ON tasks(guild_id, num);
