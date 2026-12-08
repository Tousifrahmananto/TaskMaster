import { Env, Task, Shift, postMessage, ts } from './discord';
import { shiftCutoff, workedMinutes, fmtMinutes } from './time';

export async function runCron(env: Env) {
  await autoCloseShifts(env);
  await remindDeadlines(env);
}

/** Close shifts nobody logged off from, counting time only up to the team's shift end. */
async function autoCloseShifts(env: Env) {
  const open = await env.DB.prepare('SELECT * FROM shifts WHERE end_at IS NULL').all<Shift>();
  const grace = Number(env.AUTO_CLOSE_GRACE_MIN || 60) * 60000;
  for (const s of open.results) {
    const cutoff = shiftCutoff(s.start_at, env.TZ_OFFSET, env.SHIFT_END);
    if (Date.now() < Date.parse(cutoff) + grace) continue;
    const minutes = workedMinutes(s.start_at, cutoff, s.break_minutes, s.break_start);
    const r = await env.DB.prepare(
      'UPDATE shifts SET end_at = ?, minutes = ?, break_start = NULL, auto_closed = 1 WHERE id = ? AND end_at IS NULL',
    ).bind(cutoff, minutes, s.id).run();
    if (r.meta.changes) await safePost(env, `⏰ <@${s.user_id}> you didn't /logoff, so your shift was closed at ${ts(cutoff, 't')} with **${fmtMinutes(minutes)}** counted.`);
  }
}

async function remindDeadlines(env: Env) {
  const now = new Date().toISOString();
  const in24h = new Date(Date.now() + 86400000).toISOString();
  const soon = await env.DB.prepare(
    "SELECT * FROM tasks WHERE status IN ('open','changes_requested') AND reminded_24h = 0 AND deadline > ? AND deadline <= ?",
  ).bind(now, in24h).all<Task>();
  for (const t of soon.results) {
    await safePost(env, `⏳ <@${t.assignee_id}> Task #${t.id} is due ${ts(t.deadline, 'R')}:\n> ${t.description}`);
    await env.DB.prepare('UPDATE tasks SET reminded_24h = 1 WHERE id = ?').bind(t.id).run();
  }
  const late = await env.DB.prepare(
    "SELECT * FROM tasks WHERE status IN ('open','changes_requested') AND reminded_overdue = 0 AND deadline <= ?",
  ).bind(now).all<Task>();
  for (const t of late.results) {
    await safePost(env, `⚠️ <@${t.assignee_id}> Task #${t.id} is **overdue** (was due ${ts(t.deadline, 'R')}). cc <@${t.assigner_id}>\n> ${t.description}`);
    await env.DB.prepare('UPDATE tasks SET reminded_24h = 1, reminded_overdue = 1 WHERE id = ?').bind(t.id).run();
  }
}

// One failed post shouldn't stop the rest of the run.
async function safePost(env: Env, content: string) {
  try {
    await postMessage(env, env.TASKS_CHANNEL_ID, { content });
  } catch (e) {
    console.error(e);
  }
}
