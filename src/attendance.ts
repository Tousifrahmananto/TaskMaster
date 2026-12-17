import { Env, Guild, api, postMessage, settings } from './discord';
import { localDateTime, fmtMinutes, workedMinutes, parseDeadline } from './time';

// ---------- names and threads ----------

/** The name people see in the server: nickname, then display name, then username. */
export const memberName = (m: any): string =>
  String(m?.nick || m?.user?.global_name || m?.user?.username || 'unknown').slice(0, 80);

export const saveMember = (env: Env, gid: string, userId: string, name: string) =>
  env.DB.prepare('INSERT INTO members (guild_id, user_id, name) VALUES (?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET name = excluded.name')
    .bind(gid, userId, name).run();

/** Post in the member's own thread under the attendance channel, creating it the first time (or if it was deleted). Returns the thread ID. */
export async function postAttendance(env: Env, gid: string, channelId: string, userId: string, content: string, ping = false): Promise<string> {
  const m = await env.DB.prepare('SELECT name, thread_id, history_posted FROM members WHERE guild_id = ? AND user_id = ?')
    .bind(gid, userId).first<{ name: string; thread_id: string | null; history_posted: number }>();
  const send = async (threadId: string) => {
    // Once per person: their shifts from before the thread existed, so it holds their whole history.
    if (!m?.history_posted) {
      const history = await historyMessage(env, gid, userId);
      if (history) await postMessage(env, threadId, { content: history, allowed_mentions: { parse: [] } });
      await env.DB.prepare('UPDATE members SET history_posted = 1 WHERE guild_id = ? AND user_id = ?').bind(gid, userId).run();
    }
    // The member is already in the thread, so no ping each time. Posting also un-archives it.
    await postMessage(env, threadId, { content, allowed_mentions: { parse: ping ? ['users'] : [] } });
  };
  if (m?.thread_id) {
    try {
      await send(m.thread_id);
      return m.thread_id;
    } catch (e) {
      if (!String(e).includes('→ 404')) throw e; // thread deleted: make a new one below
    }
  }
  const thread = await api(env, 'POST', `/channels/${channelId}/threads`, {
    name: `🕒 ${m?.name ?? userId}`.slice(0, 100),
    type: 11, // public thread
    auto_archive_duration: 10080,
  });
  await env.DB.prepare('UPDATE members SET thread_id = ? WHERE guild_id = ? AND user_id = ?').bind(thread.id, gid, userId).run();
  await api(env, 'PUT', `/channels/${thread.id}/thread-members/${userId}`).catch(() => {}); // so it shows in their list
  await send(thread.id);
  return thread.id;
}

/** This person's finished shifts before now (the one just closed by /logoff excluded), as a table, or null if none. */
async function historyMessage(env: Env, gid: string, userId: string): Promise<string | null> {
  const g = await env.DB.prepare('SELECT tz_offset, shift_end, grace_min FROM guilds WHERE guild_id = ?').bind(gid).first<Guild>();
  const { tz } = settings(env, g);
  const before = new Date(Date.now() - 60000).toISOString();
  const res = await env.DB.prepare(
    `SELECT s.*, m.name FROM shifts s LEFT JOIN members m ON m.guild_id = s.guild_id AND m.user_id = s.user_id
     WHERE s.guild_id = ? AND s.user_id = ? AND s.end_at IS NOT NULL AND s.end_at < ? ORDER BY s.start_at DESC LIMIT 200`,
  ).bind(gid, userId, before).all<ShiftRow>();
  if (!res.results.length) return null;
  const rows = res.results.map((r) => toRow(r, tz));
  const MAX = 30; // keeps the message under Discord's 2000 characters
  const more = rows.length > MAX ? `\n…and ${rows.length - MAX} older shifts. A lead can see them all with /timesheet or /dashboard.` : '';
  return `🗂️ **Earlier shifts** (from before this thread, times in UTC${tz})\n\`\`\`\n${toTable(rows, MAX)}\n\`\`\`${more}`;
}

// ---------- timesheet rows ----------

export type Row = { date: string; name: string; login: string; logoff: string; breakMin: number; worked: number | null; auto: boolean };

type ShiftRow = { user_id: string; name: string | null; start_at: string; end_at: string | null; minutes: number | null; break_minutes: number; break_start: string | null; auto_closed: number };

/** Shifts that started in [fromDate, toDate] (team-local YYYY-MM-DD, inclusive), newest first. */
export async function timesheet(env: Env, g: Guild, fromDate: string, toDate: string, userIds: string[] = []): Promise<Row[]> {
  const { tz } = settings(env, g);
  const from = parseDeadline(`${fromDate} 00:00`, tz)!;
  const to = new Date(Date.parse(parseDeadline(`${toDate} 00:00`, tz)!) + 86400000).toISOString();
  const res = await env.DB.prepare(
    `SELECT s.*, m.name FROM shifts s LEFT JOIN members m ON m.guild_id = s.guild_id AND m.user_id = s.user_id
     WHERE s.guild_id = ? AND s.start_at >= ? AND s.start_at < ? ${userIds.length ? `AND s.user_id IN (${userIds.map(() => '?').join(',')})` : ''}
     ORDER BY s.start_at DESC LIMIT 5000`,
  ).bind(g.guild_id, from, to, ...userIds).all<ShiftRow>();
  await fillNames(env, g.guild_id, res.results);
  return res.results.map((s) => toRow(s, tz));
}

/** Shifts from before names were saved: look the people up in Discord once and remember them. */
async function fillNames(env: Env, gid: string, rows: ShiftRow[]) {
  const missing = [...new Set(rows.filter((r) => !r.name).map((r) => r.user_id))].slice(0, 25);
  const found = new Map<string, string>();
  await Promise.all(missing.map(async (uid) => {
    try {
      const name = memberName(await api(env, 'GET', `/guilds/${gid}/members/${uid}`));
      await saveMember(env, gid, uid, name);
      found.set(uid, name);
    } catch { /* left the server: keep showing the ID */ }
  }));
  for (const r of rows) r.name ??= found.get(r.user_id) ?? null;
}

export function toRow(s: ShiftRow, tz: string): Row {
  const [date, login] = localDateTime(s.start_at, tz);
  const ended = s.end_at ? localDateTime(s.end_at, tz) : null;
  return {
    date,
    name: s.name ?? `user ${s.user_id}`,
    login,
    // A shift past midnight shows the end date too.
    logoff: !ended ? 'on shift' : ended[0] === date ? ended[1] : `${ended[0]} ${ended[1]}`,
    breakMin: s.break_minutes,
    worked: s.end_at ? s.minutes : workedMinutes(s.start_at, new Date().toISOString(), s.break_minutes, s.break_start),
    auto: !!s.auto_closed,
  };
}

const hm = (min: number | null) => (min === null ? '' : fmtMinutes(min));

/** Spreadsheet-safe cell: quoted, and a leading = + - @ can't run as a formula. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

export function toCsv(rows: Row[]): string {
  const head = ['Date', 'Name', 'Login', 'Logoff', 'Break', 'Worked', 'Worked (hours)', 'Auto-closed'];
  const lines = rows.map((r) => [
    r.date, r.name, r.login, r.logoff, hm(r.breakMin), hm(r.worked),
    r.worked === null ? '' : (r.worked / 60).toFixed(2), r.auto ? 'yes' : '',
  ].map(cell).join(','));
  return '﻿' + [head.map(cell).join(','), ...lines].join('\r\n') + '\r\n'; // BOM so Excel reads names as UTF-8
}

/** Fixed-width table for a Discord code block: one line per shift, newest first, at most `max` lines. */
export function toTable(rows: Row[], max = 40): string {
  const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n));
  const out = (r: Row) => (r.logoff.length > 8 ? `${r.logoff.slice(-5)}+1` : r.logoff); // ended the next day
  const lines = rows.slice(0, max).map((r) =>
    `${r.date.slice(5)}  ${pad(r.name, 14)}  ${r.login}  ${pad(out(r), 8)}  ${hm(r.worked)}${r.auto ? ' (auto)' : ''}`);
  return [`Date   ${pad('Name', 14)}  In     ${pad('Out', 8)}  Worked`, ...lines].join('\n');
}

/** Total worked minutes, shifts and days per person. */
export function totals(rows: Row[]) {
  const by = new Map<string, { name: string; minutes: number; shifts: number; days: Set<string> }>();
  for (const r of rows) {
    const t = by.get(r.name) ?? { name: r.name, minutes: 0, shifts: 0, days: new Set<string>() };
    t.minutes += r.worked ?? 0;
    t.shifts++;
    t.days.add(r.date);
    by.set(r.name, t);
  }
  return [...by.values()].sort((a, b) => b.minutes - a.minutes).map((t) => ({ ...t, days: t.days.size }));
}

// ---------- dashboard page ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const DAY = 86400000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function dashboardHtml(o: {
  rows: Row[]; members: { user_id: string; name: string }[]; from: string; to: string; users: string[]; gid: string; key: string; tz: string; today: string;
}): string {
  const link = (p: Record<string, string>) =>
    esc(`?${new URLSearchParams([['key', o.key], ...Object.entries(p), ...o.users.map((u) => ['user', u])])}`);
  const ranges: [string, string, string][] = [
    ['Today', o.today, o.today],
    ['Last 7 days', addDays(o.today, -6), o.today],
    ['Last 30 days', addDays(o.today, -29), o.today],
    ['This month', `${o.today.slice(0, 8)}01`, o.today],
  ];
  const chips = ranges.map(([label, f, t]) =>
    `<a class="chip${f === o.from && t === o.to ? ' on' : ''}" href="${link({ from: f, to: t })}">${label}</a>`).join('');
  const people = o.members.map((m) => `<label class="person"><input type="checkbox" name="user" value="${esc(m.user_id)}"${o.users.includes(m.user_id) ? ' checked' : ''}>${esc(m.name)}</label>`).join('');

  const sum = totals(o.rows);
  const total = sum.reduce((a, t) => a + t.minutes, 0);
  const onNow = o.rows.filter((r) => r.logoff === 'on shift');
  const top = Math.max(1, ...sum.map((t) => t.minutes));
  const stats = [
    ['Worked', fmtMinutes(total)],
    ['People', String(sum.length)],
    ['Shifts', String(o.rows.length)],
    ['Avg shift', o.rows.length ? fmtMinutes(Math.round(total / o.rows.length)) : '–'],
    ['On shift now', String(onNow.length)],
  ].map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('');

  const personRows = sum.map((t) => `<li><span class="who">${esc(t.name)}</span>
<span class="bar"><i style="width:${(t.minutes / top * 100).toFixed(1)}%"></i></span>
<b>${fmtMinutes(t.minutes)}</b><span class="sub">${t.days} day${t.days === 1 ? '' : 's'} · ${t.shifts} shift${t.shifts === 1 ? '' : 's'}</span></li>`).join('');

  // Group by day, newest first (rows already come newest first).
  const days = new Map<string, Row[]>();
  for (const r of o.rows) days.set(r.date, [...(days.get(r.date) ?? []), r]);
  const dayBlocks = [...days].map(([d, rs]) => {
    const dayTotal = rs.reduce((a, r) => a + (r.worked ?? 0), 0);
    const items = rs.map((r) => {
      const start = mins(r.login);
      const span = Math.min((r.worked ?? 0) + r.breakMin, 1440 - start); // the bar stops at midnight
      const live = r.logoff === 'on shift';
      const out = live ? '<span class="live">on shift</span>' : r.logoff.length > 5 ? `${r.logoff.slice(-5)} <small>+1 day</small>` : r.logoff;
      return `<tr${live ? ' class="is-live"' : ''}><td class="who">${esc(r.name)}${r.auto ? ' <span class="tag" title="They forgot /logoff, so the bot closed it at shift end">auto-closed</span>' : ''}</td>
<td>${r.login}</td><td>${out}</td><td class="mute">${r.breakMin ? fmtMinutes(r.breakMin) : '–'}</td><td class="n">${hm(r.worked)}</td>
<td class="tl" aria-hidden="true"><span><i style="left:${(start / 14.4).toFixed(2)}%;width:${Math.max(0.6, span / 14.4).toFixed(2)}%"></i></span></td></tr>`;
    }).join('');
    return `<section class="day"><h3>${dayLabel(d)} <span>${rs.length} shift${rs.length === 1 ? '' : 's'} · ${fmtMinutes(dayTotal)}</span></h3>
<div class="scroll"><table><thead><tr><th>Name</th><th>In</th><th>Out</th><th>Break</th><th class="n">Worked</th><th class="tl">Day timeline 00–24</th></tr></thead><tbody>${items}</tbody></table></div></section>`;
  }).join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<title>Attendance · The task master</title>
<style>
:root{--green:#00463c;--deep:#003a32;--lime:#d4f07a;--coral:#ff6f59;--ink:#121a18;--mute:#5b6a66;--rule:#e2e9e6;--panel:#f3f7f5;color-scheme:light}
*{box-sizing:border-box;min-width:0}body{margin:0;font:15px/1.5 Inter,system-ui,-apple-system,sans-serif;color:var(--ink);background:var(--panel)}
a{color:inherit}
header{background:var(--green);color:#fff;padding:22px 0 64px}
.top{max-width:1180px;margin:0 auto;padding:0 max(4vw,16px);display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center}
h1{margin:0;font-size:26px;letter-spacing:-.02em}header p{margin:2px 0 0;color:#cfe6dd;font-size:14px}
.dl{margin-left:auto;display:inline-flex;align-items:center;min-height:42px;padding:0 16px;border-radius:9px;background:var(--lime);color:#0b2a24;font-weight:600;text-decoration:none}
.dl:hover{background:#e6f5c8}
main{max-width:1180px;margin:-44px auto 40px;padding:0 max(4vw,16px)}
.card{background:#fff;border:1px solid var(--rule);border-radius:14px;padding:16px 18px;margin-bottom:16px}
form{display:flex;flex-wrap:wrap;gap:12px 14px;align-items:end}
.chips{display:flex;flex-wrap:wrap;gap:6px;width:100%}
.chip{padding:7px 12px;border-radius:999px;background:var(--panel);text-decoration:none;font-size:14px;font-weight:500;border:1px solid var(--rule)}
.chip:hover{border-color:var(--green)}.chip.on{background:var(--green);border-color:var(--green);color:#fff}
label{display:grid;gap:4px;font-size:12.5px;color:var(--mute);font-weight:600}
input,button{font:inherit;min-height:42px;padding:6px 10px;border:1px solid var(--rule);border-radius:9px;background:#fff;color:var(--ink)}
button{background:var(--green);color:#fff;border-color:var(--green);font-weight:600;padding:0 18px;cursor:pointer}
fieldset{border:0;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px;max-height:150px;overflow-y:auto}
legend{font-size:12.5px;color:var(--mute);font-weight:600;padding:0;margin-bottom:4px}
.person{display:flex;align-items:center;gap:8px;min-height:42px;padding:0 12px;border:1px solid var(--rule);border-radius:9px;font-size:14px;font-weight:500;color:var(--ink);cursor:pointer}
.person:has(:checked){border-color:var(--green);background:var(--panel)}
.person input{min-height:0;width:16px;height:16px;margin:0;accent-color:var(--green)}
button.dl{border-color:var(--lime);background:var(--lime);color:#0b2a24}button.dl:focus-visible{outline-color:#fff}
:focus-visible{outline:2px solid var(--green);outline-offset:2px}
.stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-bottom:16px}
.stat{background:#fff;border:1px solid var(--rule);border-radius:14px;padding:14px 16px}
.stat span{display:block;font-size:13px;color:var(--mute);font-weight:500}.stat b{font-size:24px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
@media(max-width:760px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
h2{font-size:17px;margin:0 0 12px}
.people{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.people li{display:grid;grid-template-columns:minmax(90px,200px) minmax(0,1fr) 72px auto;gap:12px;align-items:center}
.people .who{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar{height:10px;background:var(--panel);border-radius:5px;overflow:hidden}.bar i{display:block;height:100%;background:var(--green);border-radius:5px}
.people b{text-align:right;font-variant-numeric:tabular-nums}.sub{font-size:13px;color:var(--mute);white-space:nowrap}
@media(max-width:600px){.people li{grid-template-columns:minmax(0,1fr) auto}.people .bar{grid-column:1/-1;order:3}.people .sub{display:none}}
.day h3{font-size:15px;margin:0 0 10px;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}.day h3 span{font-weight:500;color:var(--mute);font-size:13.5px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--rule);white-space:nowrap}
th{font-size:12.5px;color:var(--mute);font-weight:600}tr:last-child td{border-bottom:0}
td.who{font-weight:600}.n{text-align:right}.mute{color:var(--mute)}small{color:var(--mute)}
.is-live td{background:#f4fbe6}.live{color:#00664f;font-weight:600}
.tag{font-size:12px;font-weight:500;background:#ffe4df;color:#8a2a1b;padding:1px 7px;border-radius:8px;margin-left:4px}
th.tl{width:34%;min-width:180px}
td.tl span{position:relative;display:block;height:10px;background:repeating-linear-gradient(90deg,var(--panel) 0 calc(25% - 1px),var(--rule) calc(25% - 1px) 25%);border-radius:5px}
td.tl i{position:absolute;top:0;bottom:0;background:var(--green);border-radius:5px}.is-live td.tl i{background:#7dbb2a}
@media(max-width:600px){.tl{display:none}th,td{padding:9px 4px}}
.empty{text-align:center;color:var(--mute);padding:28px}
</style></head><body>
<header><div class="top"><div><h1>Attendance</h1><p>${esc(dayLabel(o.from))} – ${esc(dayLabel(o.to))} · times in UTC${esc(o.tz)}</p></div>
<button class="dl" form="filter" formaction="/dash/${o.gid}.csv">Download CSV</button></div></header>
<main>
<div class="card"><form id="filter" method="get">
<div class="chips">${chips}</div>
<input type="hidden" name="key" value="${esc(o.key)}">
<label>From<input type="date" name="from" value="${o.from}" required></label>
<label>To<input type="date" name="to" value="${o.to}" required></label>
<fieldset><legend>People (tick none for everyone)</legend>${people}</fieldset>
<button type="submit">Show</button>
</form></div>
<div class="stats">${stats}</div>
${o.rows.length ? `<div class="card"><h2>Hours per person</h2><ul class="people">${personRows}</ul></div>
${dayBlocks.replace(/<section class="day">/g, '<section class="card day">')}` : '<div class="card empty">No shifts in this range. Try a longer one.</div>'}
</main></body></html>`;
}

/** GET /dash/<guild>[.csv]?key=…&from=…&to=…&user=… */
export async function handleDashboard(env: Env, gid: string, csv: boolean, params: URLSearchParams): Promise<Response> {
  const g = await env.DB.prepare('SELECT * FROM guilds WHERE guild_id = ?').bind(gid).first<Guild>();
  const key = params.get('key') ?? '';
  if (!g?.dash_key || !sameString(key, g.dash_key)) {
    return new Response('This link is wrong or was reset. A lead can run /dashboard in Discord for a new one.', { status: 403 });
  }
  const { tz } = settings(env, g);
  const today = localDateTime(new Date().toISOString(), tz)[0];
  const isDate = (d: string | null) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && parseDeadline(`${d} 00:00`, tz) !== null;
  const to = isDate(params.get('to')) ? params.get('to')! : today;
  const from = isDate(params.get('from')) ? params.get('from')! : localDateTime(new Date(Date.now() - 29 * 86400000).toISOString(), tz)[0];
  const users = params.getAll('user').filter((u) => /^\d{15,22}$/.test(u)).slice(0, 50); // D1 allows 100 values per query
  const rows = await timesheet(env, g, from, to, users);
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' };
  if (csv) {
    return new Response(toCsv(rows), {
      headers: { ...headers, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="attendance-${from}-to-${to}.csv"` },
    });
  }
  const members = (await env.DB.prepare('SELECT user_id, name FROM members WHERE guild_id = ? ORDER BY name COLLATE NOCASE').bind(gid).all<{ user_id: string; name: string }>()).results;
  return new Response(dashboardHtml({ rows, members, from, to, users, gid, key, tz, today }), {
    headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
  });
}

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
