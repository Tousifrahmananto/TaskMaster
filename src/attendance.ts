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
  const m = await env.DB.prepare('SELECT name, thread_id FROM members WHERE guild_id = ? AND user_id = ?')
    .bind(gid, userId).first<{ name: string; thread_id: string | null }>();
  const quiet = { content, allowed_mentions: { parse: ping ? ['users'] : [] } }; // the member is already in the thread; no ping each time
  if (m?.thread_id) {
    try {
      await postMessage(env, m.thread_id, quiet); // posting also un-archives the thread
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
  await postMessage(env, thread.id, quiet);
  return thread.id;
}

// ---------- timesheet rows ----------

export type Row = { date: string; name: string; login: string; logoff: string; breakMin: number; worked: number | null; auto: boolean };

type ShiftRow = { user_id: string; name: string | null; start_at: string; end_at: string | null; minutes: number | null; break_minutes: number; break_start: string | null; auto_closed: number };

/** Shifts that started in [fromDate, toDate] (team-local YYYY-MM-DD, inclusive), newest first. */
export async function timesheet(env: Env, g: Guild, fromDate: string, toDate: string, userId?: string): Promise<Row[]> {
  const { tz } = settings(env, g);
  const from = parseDeadline(`${fromDate} 00:00`, tz)!;
  const to = new Date(Date.parse(parseDeadline(`${toDate} 00:00`, tz)!) + 86400000).toISOString();
  const res = await env.DB.prepare(
    `SELECT s.*, m.name FROM shifts s LEFT JOIN members m ON m.guild_id = s.guild_id AND m.user_id = s.user_id
     WHERE s.guild_id = ? AND s.start_at >= ? AND s.start_at < ? ${userId ? 'AND s.user_id = ?' : ''}
     ORDER BY s.start_at DESC LIMIT 5000`,
  ).bind(...[g.guild_id, from, to, userId].filter((v) => v !== undefined)).all<ShiftRow>();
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

export function dashboardHtml(o: {
  rows: Row[]; members: { user_id: string; name: string }[]; from: string; to: string; user: string; gid: string; key: string; tz: string;
}): string {
  const q = (extra: Record<string, string>) =>
    esc(new URLSearchParams({ key: o.key, from: o.from, to: o.to, ...(o.user ? { user: o.user } : {}), ...extra }).toString());
  const sum = totals(o.rows);
  const people = o.members.map((m) => `<option value="${esc(m.user_id)}"${m.user_id === o.user ? ' selected' : ''}>${esc(m.name)}</option>`).join('');
  const body = o.rows.map((r) => `<tr><td>${r.date}</td><td>${esc(r.name)}</td><td>${r.login}</td><td>${r.logoff === 'on shift' ? '<span class="on">on shift</span>' : esc(r.logoff)}${r.auto ? ' <span class="tag" title="Closed by the bot at shift end">auto</span>' : ''}</td><td>${hm(r.breakMin)}</td><td class="n">${hm(r.worked)}</td></tr>`).join('');
  const sumRows = sum.map((t) => `<tr><td>${esc(t.name)}</td><td class="n">${fmtMinutes(t.minutes)}</td><td class="n">${t.days}</td><td class="n">${t.shifts}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<title>Attendance · The task master</title>
<style>
:root{--green:#00463c;--lime:#d4f07a;--ink:#121a18;--mute:#4f5d59;--rule:#dfe6e3;--panel:#f3f7f5}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 Inter,system-ui,sans-serif;color:var(--ink);background:#fff}
header{background:var(--green);color:#fff;padding:20px max(4vw,16px)}h1{margin:0;font-size:24px;letter-spacing:-.01em}header p{margin:4px 0 0;color:#d7ebe4}
main{padding:20px max(4vw,16px);max-width:1200px}
form{display:flex;flex-wrap:wrap;gap:12px;align-items:end;background:var(--panel);padding:14px 16px;border-radius:10px;margin-bottom:20px}
label{display:grid;gap:4px;font-size:13px;color:var(--mute);font-weight:600}
input,select,button,.btn{font:inherit;min-height:40px;padding:6px 10px;border:1px solid var(--rule);border-radius:8px;background:#fff;color:var(--ink)}
button{background:var(--green);color:#fff;border-color:var(--green);font-weight:600;cursor:pointer}
.btn{display:inline-flex;align-items:center;text-decoration:none;font-weight:600;background:var(--lime);border-color:var(--lime);color:#0b2a24}
h2{font-size:17px;margin:24px 0 8px}
.scroll{overflow-x:auto;border:1px solid var(--rule);border-radius:10px}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--rule);white-space:nowrap}
th{position:sticky;top:0;background:var(--panel);font-size:13px;color:var(--mute)}
tr:last-child td{border-bottom:0}td.n,th.n{text-align:right}
.on{color:#00664f;font-weight:600}.tag{font-size:12px;background:#ffe1dc;padding:1px 6px;border-radius:8px}
.empty{color:var(--mute);padding:16px}
</style></head><body>
<header><h1>Attendance</h1><p>Times are in UTC${esc(o.tz)} · ${o.rows.length} shift${o.rows.length === 1 ? '' : 's'}</p></header>
<main>
<form method="get">
<input type="hidden" name="key" value="${esc(o.key)}">
<label>From<input type="date" name="from" value="${o.from}" required></label>
<label>To<input type="date" name="to" value="${o.to}" required></label>
<label>Person<select name="user"><option value="">Everyone</option>${people}</select></label>
<button type="submit">Show</button>
<a class="btn" href="/dash/${o.gid}.csv?${q({})}">Download CSV</a>
</form>
<h2>Totals</h2>
<div class="scroll"><table><thead><tr><th>Name</th><th class="n">Worked</th><th class="n">Days</th><th class="n">Shifts</th></tr></thead><tbody>${sumRows || '<tr><td class="empty" colspan="4">No shifts in this range.</td></tr>'}</tbody></table></div>
<h2>Every shift</h2>
<div class="scroll"><table><thead><tr><th>Date</th><th>Name</th><th>Login</th><th>Logoff</th><th>Break</th><th class="n">Worked</th></tr></thead><tbody>${body || '<tr><td class="empty" colspan="6">No shifts in this range.</td></tr>'}</tbody></table></div>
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
  const user = /^\d{15,22}$/.test(params.get('user') ?? '') ? params.get('user')! : '';
  const rows = await timesheet(env, g, from, to, user || undefined);
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' };
  if (csv) {
    return new Response(toCsv(rows), {
      headers: { ...headers, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="attendance-${from}-to-${to}.csv"` },
    });
  }
  const members = (await env.DB.prepare('SELECT user_id, name FROM members WHERE guild_id = ? ORDER BY name COLLATE NOCASE').bind(gid).all<{ user_id: string; name: string }>()).results;
  return new Response(dashboardHtml({ rows, members, from, to, user, gid, key, tz }), {
    headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
  });
}

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
