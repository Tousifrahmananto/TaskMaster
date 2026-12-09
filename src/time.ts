/** "+06:00" → 360. */
export function tzMinutes(tz: string): number | null {
  const m = tz.match(/^([+-])(\d{2}):(\d{2})$/);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}

/** "YYYY-MM-DD HH:mm" in the team's UTC offset → UTC ISO, or null if invalid. */
export function parseDeadline(input: string, tzOffset: string): string | null {
  const m = input.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  const off = tzMinutes(tzOffset);
  if (!m || off === null) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const local = new Date(Date.UTC(y, mo - 1, d, h, mi));
  // Date.UTC rolls over (Feb 30 → Mar 2); reject anything that rolled.
  if (local.getUTCFullYear() !== y || local.getUTCMonth() !== mo - 1 || local.getUTCDate() !== d ||
      local.getUTCHours() !== h || local.getUTCMinutes() !== mi) return null;
  return new Date(local.getTime() - off * 60000).toISOString();
}

export const fmtMinutes = (min: number) => `${Math.floor(min / 60)}h ${min % 60}m`;

export const minutesBetween = (startIso: string, endIso: string) =>
  Math.max(0, Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000));

/** Shift length minus finished breaks and any break still running at `endAt`. */
export function workedMinutes(startAt: string, endAt: string, breakMinutes: number, breakStart: string | null) {
  const running = breakStart ? minutesBetween(breakStart, endAt) : 0;
  return Math.max(0, minutesBetween(startAt, endAt) - breakMinutes - running);
}

/** Where a forgotten shift gets cut off: the team's shift end on the day it started, or 1h after a late login. */
export function shiftCutoff(startAt: string, tzOffset: string, shiftEnd: string): string {
  const off = tzMinutes(tzOffset) ?? 0;
  const [h, mi] = shiftEnd.split(':').map(Number);
  const start = Date.parse(startAt);
  const local = new Date(start + off * 60000);
  const cutoff = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, mi) - off * 60000;
  return new Date(Math.max(cutoff, start + 3600000)).toISOString();
}

/** UTC ISO → ["YYYY-MM-DD", "HH:mm"] in the team's UTC offset. */
export function localDateTime(iso: string, tzOffset: string): [string, string] {
  const t = new Date(Date.parse(iso) + (tzMinutes(tzOffset) ?? 0) * 60000).toISOString();
  return [t.slice(0, 10), t.slice(11, 16)];
}
