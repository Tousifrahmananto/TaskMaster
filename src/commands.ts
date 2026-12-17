import { Env, Guild, Task, Shift, json, reply, ts, postMessage, editOriginal, clip, getGuild, settings } from './discord';
import { gitCommits, gitPr, gitPrs, repoList } from './github';
import { parseDeadline, fmtMinutes, minutesBetween, workedMinutes, tzMinutes } from './time';
import { encrypt, githubToken, randomHex } from './crypt';
import { memberName, saveMember, postAttendance, timesheet, toCsv, toTable, totals } from './attendance';
import { localDateTime } from './time';

// ---------- pure helpers (unit tested) ----------

export function submitError(task: Task | null, userId: string): string | null {
  if (!task) return 'No task with that ID.';
  if (task.assignee_id !== userId) return 'That task is not assigned to you.';
  if (task.status === 'submitted') return 'Already submitted — waiting for review.';
  if (task.status === 'approved') return 'That task is already approved.';
  return null;
}

export function reviewError(task: Task | null): string | null {
  if (!task) return 'Task not found.';
  if (task.status !== 'submitted') return `Task #${task.num} is \`${task.status}\`, not waiting for review.`;
  return null;
}

/** ADMINISTRATOR (0x8) or MANAGE_GUILD (0x20) in the interaction's permission bitfield. */
export const isAdmin = (perms?: string) => (BigInt(perms || '0') & 0x28n) !== 0n;

// ---------- shared ----------

const opts = (list: any[] = []): Record<string, any> => Object.fromEntries(list.map((o) => [o.name, o.value]));
const now = () => new Date().toISOString();
const NEEDS_SETUP = "This server isn't set up yet. An admin can run /setup to pick the tasks channel and lead role.";

/** Look up a task by the number people see in this server. */
export const getTask = (env: Env, gid: string, num: number) =>
  env.DB.prepare('SELECT * FROM tasks WHERE num = ? AND guild_id = ?').bind(num, gid).first<Task>();
const openShift = (env: Env, gid: string, userId: string) =>
  env.DB.prepare('SELECT * FROM shifts WHERE guild_id = ? AND user_id = ? AND end_at IS NULL').bind(gid, userId).first<Shift>();

/** Post the review message with Approve / Request changes, then mark the task submitted. */
export async function submitTask(env: Env, g: Guild, t: Task, note: string, by: string) {
  // Post first: if Discord fails the task stays open instead of stuck as submitted with no buttons.
  const msg = await postMessage(env, g.tasks_channel_id!, {
    content: `📬 <@${t.assigner_id}> **Task #${t.num}** submitted by ${by}\n> ${t.description}\n**Note:** ${note}${t.pr_url ? `\n**PR:** <${t.pr_url}>` : ''}`,
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: 'Approve', custom_id: `approve:${t.num}` },
        { type: 2, style: 4, label: 'Request changes', custom_id: `changes:${t.num}` },
      ],
    }],
  });
  await env.DB.prepare("UPDATE tasks SET status = 'submitted', submission_note = ?, submitted_at = ?, message_id = ? WHERE id = ?")
    .bind(note, now(), msg.id, t.id).run();
}

// ---------- interaction routing ----------

export async function handleInteraction(i: any, env: Env, ctx: ExecutionContext, origin: string): Promise<Response> {
  if (i.type === 1) return json({ type: 1 }); // PING

  const gid: string | undefined = i.guild_id;
  if (!gid || !i.member) return reply('Use this bot inside a server.', true);
  const g = await getGuild(env, gid);
  const userId: string = i.member.user.id;
  const isLead = !!g?.lead_role_id && (i.member.roles ?? []).includes(g.lead_role_id);
  const leadOnly = () =>
    reply(g?.lead_role_id ? 'Only team leads can do that.' : 'No lead role is set yet. An admin can run /setup and pick one.', true);

  if (i.type === 4) { // autocomplete for /git repo
    const focused = (i.data.options?.[0]?.options ?? []).find((o: any) => o.focused);
    const q = String(focused?.value ?? '').toLowerCase();
    const choices = repoList(g).filter((r) => r.toLowerCase().includes(q)).slice(0, 25).map((r) => ({ name: r, value: r }));
    return json({ type: 8, data: { choices } });
  }

  if (i.type === 2) {
    const o = opts(i.data.options);
    switch (i.data.name) {
      case 'login': case 'logoff': case 'break': case 'resume': {
        const fn = { login, logoff, break: startBreak, resume }[i.data.name as 'login'];
        const r = await fn(env, gid, userId);
        return 'error' in r ? reply(r.error, true) : shiftReply(env, ctx, g, i, gid, userId, r.text);
      }
      case 'timesheet': return isLead && g ? timesheetFile(env, g, o) : leadOnly();
      case 'dashboard': return isLead && g ? dashboardLink(env, g, o.reset === true, origin) : leadOnly();
      case 'assign':
        if (!isLead) return leadOnly();
        return g?.tasks_channel_id ? assign(env, g, userId, o) : reply(NEEDS_SETUP, true);
      case 'submit': return g?.tasks_channel_id ? submit(env, g, userId, o) : reply(NEEDS_SETUP, true);
      case 'status': return status(env, gid, o.user);
      case 'report': return isLead ? report(env, gid, o.days ?? 7) : leadOnly();
      case 'linkgithub': return linkGithub(env, userId, o.username);
      case 'setup':
        return isAdmin(i.member.permissions) ? setup(env, gid, o, origin) : reply('Only server admins (Manage Server) can run /setup.', true);
      case 'git': {
        const sub = i.data.options[0];
        const so = opts(sub.options);
        // GitHub can be slower than Discord's 3s window: defer, then fill in.
        const work = githubToken(env, g).then((token) =>
          sub.name === 'commits' ? gitCommits(token, g, so.repo, so.branch, so.count ?? 5)
          : sub.name === 'pr' ? gitPr(token, g, so.repo, so.number)
          : gitPrs(token, g, so.repo));
        ctx.waitUntil(work.catch((e: Error) => `⚠️ ${e.message}`).then((c) => editOriginal(env, i.token, c)));
        return json({ type: 5 });
      }
    }
    return reply('Unknown command.', true);
  }

  // Review buttons (type 3) and the request-changes modal (type 5)
  if (i.type === 3 || i.type === 5) {
    if (!isLead) return leadOnly();
    const [action, idStr] = String(i.data.custom_id).split(':');
    const id = Number(idStr);
    if (action === 'changes') {
      return json({
        type: 9,
        data: {
          custom_id: `changesmodal:${id}`,
          title: `Request changes on #${id}`,
          components: [{ type: 1, components: [{ type: 4, custom_id: 'note', label: 'What needs to change?', style: 2, required: true, max_length: 1000 }] }],
        },
      });
    }
    if (action === 'approve' || action === 'changesmodal') {
      const note: string | null = action === 'changesmodal' ? i.data.components[0].components[0].value : null;
      return review(env, gid, i, userId, id, note);
    }
  }
  return reply('Unsupported interaction.', true);
}

// ---------- server setup ----------

async function setup(env: Env, gid: string, o: Record<string, any>, origin: string) {
  const errors: string[] = [];
  if (o.timezone !== undefined && tzMinutes(o.timezone) === null) errors.push('Timezone must look like `+06:00` or `-05:00`.');
  if (o.shift_end !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.shift_end)) errors.push('Shift end must look like `21:00`.');
  let repos: string | undefined;
  if (o.repos !== undefined) {
    const list = String(o.repos).split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length > 10 || list.some((r) => !/^[\w.-]+\/[\w.-]+$/.test(r))) errors.push('Repos must be a comma-separated list of `org/repo`, up to 10.');
    else repos = list.join(',');
  }
  let tokenEnc: string | null | undefined;
  if (o.github_token !== undefined) {
    if (o.github_token.trim() === 'clear') tokenEnc = null;
    else if (!env.ENCRYPTION_KEY) errors.push("The bot's owner has to set ENCRYPTION_KEY before servers can save GitHub tokens.");
    else tokenEnc = await encrypt(env.ENCRYPTION_KEY, o.github_token.trim());
  }
  if (errors.length) return reply(errors.join('\n'), true);

  await env.DB.prepare('INSERT INTO guilds (guild_id, webhook_secret) VALUES (?, ?) ON CONFLICT(guild_id) DO NOTHING')
    .bind(gid, randomHex()).run();
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { if (v !== undefined) { sets.push(`${col} = ?`); vals.push(v); } };
  set('tasks_channel_id', o.tasks_channel);
  set('feed_channel_id', o.feed_channel);
  set('attendance_channel_id', o.attendance_channel);
  set('lead_role_id', o.lead_role);
  set('repos', repos);
  set('tz_offset', o.timezone);
  set('shift_end', o.shift_end);
  set('grace_min', o.grace_minutes);
  set('gh_token_enc', tokenEnc);
  if (sets.length) await env.DB.prepare(`UPDATE guilds SET ${sets.join(', ')} WHERE guild_id = ?`).bind(...vals, gid).run();

  const g = (await getGuild(env, gid))!;
  const s = settings(env, g);
  const or = (v: string | null, f: (x: string) => string) => (v ? f(v) : '_not set_');
  return reply([
    '**Server setup** (run /setup again to change anything)',
    `Tasks channel: ${or(g.tasks_channel_id, (c) => `<#${c}>`)}`,
    `Dev feed channel: ${or(g.feed_channel_id, (c) => `<#${c}>`)}`,
    `Attendance channel: ${or(g.attendance_channel_id, (c) => `<#${c}> (one thread per person)`)}`,
    `Lead role: ${or(g.lead_role_id, (r) => `<@&${r}>`)}`,
    `Repos: ${repoList(g).join(', ') || '_none_'}`,
    `Timezone ${s.tz} · shifts end ${s.shiftEnd} · auto-close ${s.graceMin} min later`,
    `GitHub token: ${g.gh_token_enc ? "this server's own (saved encrypted)" : env.GITHUB_TOKEN ? "the bot's default" : 'none (public repos only)'}`,
    '',
    '**GitHub webhook** — add in each repo (or your org): Settings → Webhooks → Add webhook',
    `Payload URL: \`${origin}/github/${gid}\``,
    `Secret: \`${g.webhook_secret}\``,
    'Content type: `application/json` · Events: Pushes, Pull requests, Pull request reviews, Workflow runs',
    '',
    '_Make sure the bot can view and send messages in these channels. In the attendance channel it also needs Create Public Threads and Send Messages in Threads._',
  ].join('\n'), true);
}

// ---------- shifts ----------

type ShiftResult = { text: string } | { error: string };

async function login(env: Env, gid: string, userId: string): Promise<ShiftResult> {
  const start = now();
  try {
    await env.DB.prepare('INSERT INTO shifts (guild_id, user_id, start_at) VALUES (?, ?, ?)').bind(gid, userId, start).run();
  } catch (e) {
    if (String(e).includes('UNIQUE')) return { error: "You're already on shift. Use /logoff first." };
    throw e;
  }
  return { text: `🟢 <@${userId}> started their shift at ${ts(start, 't')}.` };
}

async function logoff(env: Env, gid: string, userId: string): Promise<ShiftResult> {
  const s = await openShift(env, gid, userId);
  if (!s) return { error: "You're not on shift. Use /login first." };
  const end = now();
  const minutes = workedMinutes(s.start_at, end, s.break_minutes, s.break_start);
  const breaks = minutesBetween(s.start_at, end) - minutes;
  await env.DB.prepare('UPDATE shifts SET end_at = ?, minutes = ?, break_start = NULL WHERE id = ?').bind(end, minutes, s.id).run();
  return { text: `🔴 <@${userId}> ended their shift: ${ts(s.start_at, 't')} → ${ts(end, 't')}, worked **${fmtMinutes(minutes)}**${breaks ? ` (${fmtMinutes(breaks)} break)` : ''}.` };
}

async function startBreak(env: Env, gid: string, userId: string): Promise<ShiftResult> {
  const s = await openShift(env, gid, userId);
  if (!s) return { error: "You're not on shift." };
  if (s.break_start) return { error: "You're already on a break. Use /resume." };
  await env.DB.prepare('UPDATE shifts SET break_start = ? WHERE id = ?').bind(now(), s.id).run();
  return { text: `☕ <@${userId}> is on a break.` };
}

async function resume(env: Env, gid: string, userId: string): Promise<ShiftResult> {
  const s = await openShift(env, gid, userId);
  if (!s?.break_start) return { error: "You're not on a break." };
  const mins = minutesBetween(s.break_start, now());
  await env.DB.prepare('UPDATE shifts SET break_minutes = break_minutes + ?, break_start = NULL WHERE id = ?').bind(mins, s.id).run();
  return { text: `▶️ <@${userId}> is back (break: ${fmtMinutes(mins)}).` };
}

/**
 * With an attendance channel: post in the member's own thread and tell them privately where it went.
 * Without one: reply in the channel the command was used in, as before.
 */
function shiftReply(env: Env, ctx: ExecutionContext, g: Guild | null, i: any, gid: string, userId: string, text: string) {
  const save = saveMember(env, gid, userId, memberName(i.member));
  const channel = g?.attendance_channel_id;
  if (!channel) {
    ctx.waitUntil(save.catch(console.error));
    return reply(text);
  }
  // Creating a thread can take more than Discord's 3 s, so answer privately now and fill in the result.
  ctx.waitUntil(save
    .then(() => postAttendance(env, gid, channel, userId, text))
    .then((thread) => `${text}\nRecorded in your thread: <#${thread}>`)
    .catch((e) => {
      console.error(e);
      return `${text}\n⚠️ Saved, but I couldn't post in <#${channel}>. An admin should give the bot Create Public Threads and Send Messages in Threads there.`;
    })
    .then((c) => editOriginal(env, i.token, c)));
  return json({ type: 5, data: { flags: 64 } });
}

// ---------- timesheets ----------

/** /timesheet [user … user5] [days] [file]: a table of shifts (plus a CSV if asked), only shown to the lead who asked. */
async function timesheetFile(env: Env, g: Guild, o: Record<string, any>) {
  const { tz } = settings(env, g);
  const days = o.days ?? 7;
  const to = localDateTime(now(), tz)[0];
  const from = localDateTime(new Date(Date.now() - (days - 1) * 86400000).toISOString(), tz)[0];
  const rows = await timesheet(env, g, from, to, [o.user, o.user2, o.user3, o.user4, o.user5].filter(Boolean));
  if (!rows.length) return reply(`No shifts between ${from} and ${to}.`, true);
  const MAX = 40;
  const more = rows.length > MAX ? `\n…and ${rows.length - MAX} older shifts. Use \`file:True\` or /dashboard to see them all.` : '';
  const embed = {
    title: `Timesheet ${from} → ${to}`,
    color: 0x00463c,
    description: clip('```\n' + toTable(rows, MAX) + '\n```' + more, 4096),
    fields: totals(rows).slice(0, 25).map((t) => ({
      name: clip(t.name, 256),
      value: `**${fmtMinutes(t.minutes)}** · ${t.days} day${t.days === 1 ? '' : 's'} · ${t.shifts} shift${t.shifts === 1 ? '' : 's'}`,
      inline: true,
    })),
    footer: { text: `${rows.length} shift${rows.length === 1 ? '' : 's'} · times in UTC${tz}${o.file ? '' : ' · add file:True for a spreadsheet'}` },
  };
  const data = { embeds: [embed], flags: 64, allowed_mentions: { parse: [] } };
  if (!o.file) return json({ type: 4, data });
  const filename = `timesheet-${from}-to-${to}.csv`;
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ type: 4, data: { ...data, attachments: [{ id: 0, filename }] } }));
  form.append('files[0]', new Blob([toCsv(rows)], { type: 'text/csv' }), filename);
  return new Response(form);
}

/** /dashboard [reset]: a private link to the attendance web page. */
async function dashboardLink(env: Env, g: Guild, reset: boolean, origin: string) {
  let key = g.dash_key;
  if (!key || reset) {
    key = randomHex();
    await env.DB.prepare('UPDATE guilds SET dash_key = ? WHERE guild_id = ?').bind(key, g.guild_id).run();
  }
  return reply([
    `**Attendance dashboard:** ${origin}/dash/${g.guild_id}?key=${key}`,
    'Anyone with this link can see every shift, so only share it with leads.',
    reset ? 'The old link no longer works.' : 'If it leaks, run `/dashboard reset:True` to make a new one and turn the old one off.',
  ].join('\n'), true);
}

// ---------- tasks ----------

async function assign(env: Env, g: Guild, assignerId: string, o: Record<string, any>) {
  const { tz } = settings(env, g);
  const deadline = parseDeadline(o.deadline, tz);
  if (!deadline) return reply(`Deadline must look like \`2026-12-31 17:00\` (timezone ${tz}).`, true);
  const id = await nextTask(env, g.guild_id, o.user, assignerId, o.description, deadline);
  try {
    await postMessage(env, g.tasks_channel_id!, {
      content: `📋 **Task #${id}** for <@${o.user}> from <@${assignerId}>\n> ${o.description}\nDue ${ts(deadline, 'F')} (${ts(deadline, 'R')})\n_Put \`task-${id}\` in your PR title or branch to link it._`,
    });
  } catch (e) {
    return reply(`Task #${id} saved, but posting to the tasks channel failed: ${(e as Error).message}`, true);
  }
  return reply(`Task #${id} assigned to <@${o.user}>.`, true);
}

/** Insert a task with this server's next number. Two leads assigning at once collide on the unique index, so retry. */
async function nextTask(env: Env, gid: string, user: string, by: string, description: string, deadline: string): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    try {
      const row = await env.DB.prepare(
        `INSERT INTO tasks (guild_id, num, assignee_id, assigner_id, description, deadline, created_at)
         VALUES (?1, (SELECT COALESCE(MAX(num), 0) + 1 FROM tasks WHERE guild_id = ?1), ?2, ?3, ?4, ?5, ?6) RETURNING num`,
      ).bind(gid, user, by, description, deadline, now()).first<{ num: number }>();
      return row!.num;
    } catch (e) {
      if (attempt >= 3 || !String(e).includes('UNIQUE')) throw e;
    }
  }
}

async function submit(env: Env, g: Guild, userId: string, o: Record<string, any>) {
  const task = await getTask(env, g.guild_id, o.task_id);
  const err = submitError(task, userId);
  if (err) return reply(err, true);
  await submitTask(env, g, task!, o.note, `<@${userId}>`);
  return reply(`Task #${task!.num} submitted for review.`, true);
}

async function review(env: Env, gid: string, i: any, leadId: string, id: number, note: string | null) {
  const task = await getTask(env, gid, id);
  const err = reviewError(task);
  if (err) return reply(err, true);
  const status = note === null ? 'approved' : 'changes_requested';
  // Guard on status so two leads clicking at once can't both win.
  const res = await env.DB.prepare(
    "UPDATE tasks SET status = ?, reviewer_id = ?, review_note = ?, reviewed_at = ? WHERE id = ? AND status = 'submitted'",
  ).bind(status, leadId, note, now(), task!.id).run();
  if (!res.meta.changes) return reply('Someone already reviewed this task.', true);

  const line = note === null ? `✅ Approved by <@${leadId}>` : `🔁 Changes requested by <@${leadId}>: ${note}`;
  await postMessage(env, i.channel_id, {
    content: note === null
      ? `✅ <@${task!.assignee_id}> Task #${id} was approved by <@${leadId}>.`
      : `🔁 <@${task!.assignee_id}> Task #${id} needs changes:\n> ${note}\nFix it and /submit again.`,
  });
  // Update the review message in place and drop its buttons.
  return json({
    type: 7,
    data: { content: clip(`${i.message.content}\n${line}`), components: [], allowed_mentions: { parse: [] } },
  });
}

// ---------- status / report / linking ----------

async function status(env: Env, gid: string, user?: string) {
  const shifts = await env.DB.prepare(`SELECT * FROM shifts WHERE guild_id = ? AND end_at IS NULL${user ? ' AND user_id = ?' : ''} ORDER BY start_at`)
    .bind(gid, ...(user ? [user] : [])).all<Shift>();
  const tasks = await env.DB.prepare(
    `SELECT * FROM tasks WHERE guild_id = ? AND status != 'approved'${user ? ' AND assignee_id = ?' : ''} ORDER BY deadline LIMIT 25`,
  ).bind(gid, ...(user ? [user] : [])).all<Task>();

  const t = now();
  const shiftLines = shifts.results.map((s) =>
    `• <@${s.user_id}> since ${ts(s.start_at, 't')} (${fmtMinutes(workedMinutes(s.start_at, t, s.break_minutes, s.break_start))} worked)${s.break_start ? ' ☕ on break' : ''}`);
  const taskLines = tasks.results.map((k) => {
    const late = k.status !== 'submitted' && k.deadline < t ? ' ⚠️ **overdue**' : '';
    const pr = k.pr_url ? ` [PR](<${k.pr_url}>)` : '';
    return `• #${k.num} \`${k.status}\` <@${k.assignee_id}> — ${clip(k.description, 80)} — due ${ts(k.deadline, 'R')}${late}${pr}`;
  });
  return reply(
    `**On shift**\n${shiftLines.join('\n') || '_nobody_'}\n\n**Pending tasks**\n${taskLines.join('\n') || '_none_'}`,
  );
}

async function report(env: Env, gid: string, days: number) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const hours = await env.DB.prepare(
    'SELECT user_id, SUM(minutes) AS m, COUNT(*) AS n, SUM(auto_closed) AS a FROM shifts WHERE guild_id = ? AND end_at IS NOT NULL AND start_at >= ? GROUP BY user_id ORDER BY m DESC',
  ).bind(gid, since).all<{ user_id: string; m: number; n: number; a: number }>();
  const done = await env.DB.prepare(
    "SELECT assignee_id, COUNT(*) AS n FROM tasks WHERE guild_id = ? AND status = 'approved' AND reviewed_at >= ? GROUP BY assignee_id",
  ).bind(gid, since).all<{ assignee_id: string; n: number }>();
  const approved = new Map(done.results.map((r) => [r.assignee_id, r.n]));
  const users = new Set([...hours.results.map((r) => r.user_id), ...approved.keys()]);
  const byUser = new Map(hours.results.map((r) => [r.user_id, r]));
  const lines = [...users].map((u) => {
    const h = byUser.get(u);
    const auto = h?.a ? ` (${h.a} auto-closed)` : '';
    return `• <@${u}> — **${fmtMinutes(h?.m ?? 0)}** over ${h?.n ?? 0} shift(s)${auto}, ${approved.get(u) ?? 0} task(s) approved`;
  });
  return reply(`**Report — last ${days} day(s)**\n${lines.join('\n') || '_no activity_'}`);
}

async function linkGithub(env: Env, userId: string, username: string) {
  if (!/^[A-Za-z0-9-]{1,39}$/.test(username)) return reply("That doesn't look like a GitHub username.", true);
  try {
    await env.DB.prepare(
      'INSERT INTO github_users (discord_id, github_login) VALUES (?, ?) ON CONFLICT(discord_id) DO UPDATE SET github_login = excluded.github_login',
    ).bind(userId, username).run();
  } catch (e) {
    if (String(e).includes('UNIQUE')) return reply(`\`${username}\` is already linked to someone else.`, true);
    throw e;
  }
  return reply(`Linked you to GitHub \`${username}\`. You'll be pinged for your CI failures and change requests.`, true);
}
