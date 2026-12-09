import { Env, Task, Shift, Guild, postMessage, ts, settings } from './discord';
import { shiftCutoff, workedMinutes, fmtMinutes } from './time';
import { postAttendance } from './attendance';

export async function runCron(env: Env) {
  await autoCloseShifts(env);
  await remindDeadlines(env);
}

type WithGuild = Partial<Pick<Guild, 'tz_offset' | 'shift_end' | 'grace_min' | 'tasks_channel_id' | 'attendance_channel_id'>>;

/** Close shifts nobody logged off from, counting time only up to that server's shift end. */
async function autoCloseShifts(env: Env) {
  const open = await env.DB.prepare(
    'SELECT s.*, g.tz_offset, g.shift_end, g.grace_min, g.tasks_channel_id, g.attendance_channel_id FROM shifts s LEFT JOIN guilds g ON g.guild_id = s.guild_id WHERE s.end_at IS NULL',
  ).all<Shift & WithGuild>();
  for (const s of open.results) {
    const { tz, shiftEnd, graceMin } = settings(env, s);
    const cutoff = shiftCutoff(s.start_at, tz, shiftEnd);
    if (Date.now() < Date.parse(cutoff) + graceMin * 60000) continue;
    const minutes = workedMinutes(s.start_at, cutoff, s.break_minutes, s.break_start);
    const r = await env.DB.prepare(
      'UPDATE shifts SET end_at = ?, minutes = ?, break_start = NULL, auto_closed = 1 WHERE id = ? AND end_at IS NULL',
    ).bind(cutoff, minutes, s.id).run();
    if (!r.meta.changes) continue;
    const msg = `⏰ <@${s.user_id}> you didn't /logoff, so your shift was closed at ${ts(cutoff, 't')} with **${fmtMinutes(minutes)}** counted.`;
    if (s.attendance_channel_id) {
      // Thread messages don't ping, so this one mentions them on purpose.
      try { await postAttendance(env, s.guild_id, s.attendance_channel_id, s.user_id, msg, true); continue; } catch (e) { console.error(e); }
    }
    await safePost(env, s.tasks_channel_id, msg);
  }
}

async function remindDeadlines(env: Env) {
  const now = new Date().toISOString();
  const in24h = new Date(Date.now() + 86400000).toISOString();
  const base = 'SELECT t.*, g.tasks_channel_id FROM tasks t LEFT JOIN guilds g ON g.guild_id = t.guild_id WHERE t.status IN (\'open\',\'changes_requested\')';
  const soon = await env.DB.prepare(`${base} AND t.reminded_24h = 0 AND t.deadline > ? AND t.deadline <= ?`)
    .bind(now, in24h).all<Task & WithGuild>();
  for (const t of soon.results) {
    await safePost(env, t.tasks_channel_id, `⏳ <@${t.assignee_id}> Task #${t.num} is due ${ts(t.deadline, 'R')}:\n> ${t.description}`);
    await env.DB.prepare('UPDATE tasks SET reminded_24h = 1 WHERE id = ?').bind(t.id).run();
  }
  const late = await env.DB.prepare(`${base} AND t.reminded_overdue = 0 AND t.deadline <= ?`).bind(now).all<Task & WithGuild>();
  for (const t of late.results) {
    await safePost(env, t.tasks_channel_id, `⚠️ <@${t.assignee_id}> Task #${t.num} is **overdue** (was due ${ts(t.deadline, 'R')}). cc <@${t.assigner_id}>\n> ${t.description}`);
    await env.DB.prepare('UPDATE tasks SET reminded_24h = 1, reminded_overdue = 1 WHERE id = ?').bind(t.id).run();
  }
}

// One failed post shouldn't stop the rest of the run; servers without a tasks channel get no post.
async function safePost(env: Env, channelId: string | null | undefined, content: string) {
  if (!channelId) return;
  try {
    await postMessage(env, channelId, { content });
  } catch (e) {
    console.error(e);
  }
}
