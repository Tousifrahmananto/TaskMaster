import { describe, it, expect } from 'vitest';
import { toRow, toCsv, toTable, totals, dashboardHtml } from '../src/attendance';
import { localDateTime } from '../src/time';
import { submitError, reviewError, isAdmin } from '../src/commands';
import { encrypt, decrypt } from '../src/crypt';
import { parseDeadline, fmtMinutes, minutesBetween, workedMinutes, shiftCutoff } from '../src/time';
import { verifyGithub, formatEvent, taskRefs, pingLogin, pickRepo } from '../src/github';
import { verifyDiscord } from '../src/discord';

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const enc = new TextEncoder();

describe('deadline + hours', () => {
  it('converts local time to UTC', () => {
    expect(parseDeadline('2026-12-31 17:00', '+06:00')).toBe('2026-12-31T11:00:00.000Z');
    expect(parseDeadline('2026-01-01 01:30', '-05:00')).toBe('2026-01-01T06:30:00.000Z');
  });
  it('rejects bad input', () => {
    for (const bad of ['tomorrow', '2026-02-30 10:00', '2026-13-01 10:00', '2026-12-31 25:00', '2026-12-31'])
      expect(parseDeadline(bad, '+00:00')).toBeNull();
  });
  it('computes hours', () => {
    expect(minutesBetween('2026-01-01T09:00:00Z', '2026-01-01T17:45:00Z')).toBe(525);
    expect(fmtMinutes(525)).toBe('8h 45m');
  });
});

describe('task transitions', () => {
  const base = { id: 1, num: 1, assignee_id: 'u1', assigner_id: 'lead', description: 'x', deadline: '', submission_note: null, pr_url: null };
  it('only the assignee can submit an open / changes_requested task', () => {
    expect(submitError({ ...base, status: 'open' }, 'u1')).toBeNull();
    expect(submitError({ ...base, status: 'changes_requested' }, 'u1')).toBeNull();
    expect(submitError({ ...base, status: 'open' }, 'u2')).toMatch(/not assigned/);
    expect(submitError({ ...base, status: 'submitted' }, 'u1')).toMatch(/Already/);
    expect(submitError({ ...base, status: 'approved' }, 'u1')).toMatch(/approved/);
    expect(submitError(null, 'u1')).toMatch(/No task/);
  });
  it('only submitted tasks can be reviewed', () => {
    expect(reviewError({ ...base, status: 'submitted' })).toBeNull();
    expect(reviewError({ ...base, status: 'open' })).toMatch(/not waiting/);
  });
});

describe('signatures', () => {
  it('verifies GitHub HMAC', async () => {
    const key = await crypto.subtle.importKey('raw', enc.encode('s3cret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = 'sha256=' + hex(await crypto.subtle.sign('HMAC', key, enc.encode('{"a":1}')));
    expect(await verifyGithub('s3cret', '{"a":1}', sig)).toBe(true);
    expect(await verifyGithub('s3cret', '{"a":2}', sig)).toBe(false);
    expect(await verifyGithub('s3cret', '{"a":1}', null)).toBe(false);
  });
  it('verifies Discord Ed25519', async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = hex(await crypto.subtle.exportKey('raw', kp.publicKey) as ArrayBuffer);
    const sig = hex(await crypto.subtle.sign('Ed25519', kp.privateKey, enc.encode('123{"type":1}')));
    expect(await verifyDiscord(pub, sig, '123', '{"type":1}')).toBe(true);
    expect(await verifyDiscord(pub, sig, '124', '{"type":1}')).toBe(false);
    expect(await verifyDiscord(pub, '', '123', '{"type":1}')).toBe(false);
  });
});

describe('github feed', () => {
  it('formats a push and caps at 10 commits', () => {
    const commits = Array.from({ length: 12 }, (_, i) => ({
      id: `abcdef${i}000`, url: `https://x/${i}`, message: `msg ${i}\nbody`, author: { username: 'dev' },
    }));
    const out = formatEvent('push', {
      ref: 'refs/heads/feature/login', commits, pusher: { name: 'dev' }, compare: 'https://x/compare',
      repository: { full_name: 'org/app' },
    })!;
    expect(out).toContain('pushed 12 commit(s) to `feature/login`');
    expect(out).toContain('msg 9');
    expect(out).not.toContain('msg 10');
    expect(out).not.toContain('body');
    expect(out).toContain('…and 2 more');
  });
  it('labels merged PRs and ignores noise', () => {
    const pr = { number: 7, title: 'Add X', user: { login: 'dev' }, head: { ref: 'f' }, base: { ref: 'main' }, html_url: 'u', merged: true };
    expect(formatEvent('pull_request', { action: 'closed', pull_request: pr })).toContain('merged');
    expect(formatEvent('pull_request', { action: 'labeled', pull_request: pr })).toBeNull();
    expect(formatEvent('push', { ref: 'refs/tags/v1', commits: [] })).toBeNull();
    expect(formatEvent('ping', {})).toBeNull();
  });
});

describe('breaks + auto-close', () => {
  it('subtracts finished and running breaks', () => {
    expect(workedMinutes('2026-01-01T08:00:00Z', '2026-01-01T15:00:00Z', 30, null)).toBe(390);
    expect(workedMinutes('2026-01-01T08:00:00Z', '2026-01-01T15:00:00Z', 30, '2026-01-01T14:30:00Z')).toBe(360);
    // break started after the cutoff counts as zero
    expect(workedMinutes('2026-01-01T08:00:00Z', '2026-01-01T15:00:00Z', 0, '2026-01-01T16:00:00Z')).toBe(420);
  });
  it('cuts off at 21:00 Dhaka time on the start day', () => {
    // 14:00 Dhaka = 08:00Z → cutoff 21:00 Dhaka = 15:00Z
    expect(shiftCutoff('2026-01-01T08:00:00Z', '+06:00', '21:00')).toBe('2026-01-01T15:00:00.000Z');
    // login 21:30 Dhaka → 1h after login
    expect(shiftCutoff('2026-01-01T15:30:00Z', '+06:00', '21:00')).toBe('2026-01-01T16:30:00.000Z');
    // 01:00 Dhaka on Jan 2 is still Jan 1 in UTC; cutoff must use the Dhaka date
    expect(shiftCutoff('2026-01-01T19:00:00Z', '+06:00', '21:00')).toBe('2026-01-02T15:00:00.000Z');
  });
});

describe('repos, task links, pings', () => {
  const g = { repos: 'org/api, org/web' };
  it('picks only tracked repos', () => {
    expect(pickRepo(g)).toBe('org/api');
    expect(pickRepo(g, 'ORG/web')).toBe('org/web');
    expect(() => pickRepo(g, 'evil/repo')).toThrow(/Unknown repo/);
    expect(() => pickRepo({ repos: '' })).toThrow(/no repos/);
    expect(() => pickRepo(null)).toThrow(/no repos/);
  });
  it('finds task refs in titles and branches', () => {
    expect(taskRefs('Fix login (task-12) feature/task_7-x Task #3 Task 12')).toEqual([12, 7, 3]);
    expect(taskRefs('multitask-5 tasks')).toEqual([]);
  });
  it('pings on CI failure and change requests only', () => {
    expect(pingLogin('workflow_run', { action: 'completed', workflow_run: { conclusion: 'failure', actor: { login: 'dev' } } })).toBe('dev');
    expect(pingLogin('workflow_run', { action: 'completed', workflow_run: { conclusion: 'success', actor: { login: 'dev' } } })).toBeNull();
    expect(pingLogin('pull_request_review', { review: { state: 'changes_requested' }, pull_request: { user: { login: 'au' } } })).toBe('au');
  });
  it('formats CI failures', () => {
    const out = formatEvent('workflow_run', { action: 'completed', repository: { full_name: 'org/api' },
      workflow_run: { conclusion: 'failure', name: 'CI', head_branch: 'main', actor: { login: 'dev' }, head_commit: { message: 'oops\nmore' }, html_url: 'u' } });
    expect(out).toContain('CI failed');
    expect(out).toContain('`main`');
  });
});

describe('multi-server', () => {
  it('detects admins from the permission bitfield', () => {
    expect(isAdmin('8')).toBe(true); // Administrator
    expect(isAdmin('32')).toBe(true); // Manage Server
    expect(isAdmin('2147483647')).toBe(true);
    expect(isAdmin('1024')).toBe(false); // View Channel only
    expect(isAdmin(undefined)).toBe(false);
  });
  it('encrypts saved GitHub tokens and rejects the wrong key', async () => {
    const box = await encrypt('key-1', 'github_pat_abc');
    expect(box).not.toContain('github_pat_abc');
    expect(await decrypt('key-1', box)).toBe('github_pat_abc');
    await expect(decrypt('key-2', box)).rejects.toThrow();
  });
});

describe('attendance timesheet', () => {
  const base = { user_id: '1', name: 'Rafi', break_minutes: 20, break_start: null, auto_closed: 0 };

  it('shows times in team time, and the end date for shifts past midnight', () => {
    expect(localDateTime('2026-12-08T08:01:00.000Z', '+06:00')).toEqual(['2026-12-08', '14:01']);
    const r = toRow({ ...base, start_at: '2026-12-08T15:00:00.000Z', end_at: '2026-12-08T19:30:00.000Z', minutes: 250 }, '+06:00');
    expect(r).toMatchObject({ date: '2026-12-08', login: '21:00', logoff: '2026-12-09 01:30', worked: 250 });
  });

  it('marks open shifts and auto-closed ones', () => {
    const open = toRow({ ...base, start_at: new Date(Date.now() - 3600000).toISOString(), end_at: null, minutes: null, break_minutes: 0 }, '+00:00');
    expect(open.logoff).toBe('on shift');
    expect(open.worked).toBeGreaterThanOrEqual(59);
    expect(toRow({ ...base, start_at: '2026-12-08T08:00:00Z', end_at: '2026-12-08T15:00:00Z', minutes: 400, auto_closed: 1 }, '+06:00').auto).toBe(true);
  });

  it('writes a spreadsheet-safe CSV', () => {
    const csv = toCsv([{ date: '2026-12-08', name: '=HYPERLINK("x")', login: '14:01', logoff: '20:30', breakMin: 20, worked: 369, auto: false }]);
    const [head, row] = csv.replace('﻿', '').trim().split('\r\n');
    expect(head).toBe('"Date","Name","Login","Logoff","Break","Worked","Worked (hours)","Auto-closed"');
    expect(row).toBe('"2026-12-08","\'=HYPERLINK(""x"")","14:01","20:30","0h 20m","6h 9m","6.15",""');
  });

  it('lines up a table for Discord', () => {
    const r = { date: '2026-12-08', name: 'A very long display name', login: '21:00', logoff: '2026-12-09 01:30', breakMin: 0, worked: 270, auto: true };
    expect(toTable([r, { ...r, name: 'Rafi', logoff: 'on shift', worked: 5, auto: false }]).split('\n')).toEqual([
      'Date   Name            In     Out       Worked',
      '12-08  A very long d…  21:00  01:30+1   4h 30m (auto)',
      '12-08  Rafi            21:00  on shift  0h 5m',
    ]);
    expect(toTable([r, r, r], 2).split('\n')).toHaveLength(3);
  });

  it('keeps several people ticked on the dashboard and in its range links', () => {
    const members = ['1', '2', '3'].map((user_id) => ({ user_id, name: `<b>${user_id}` }));
    const html = dashboardHtml({ rows: [], members, from: '2026-12-01', to: '2026-12-08', users: ['1', '3'], gid: '9', key: 'k', tz: '+06:00', today: '2026-12-08' });
    expect([...html.matchAll(/value="(\d)" checked/g)].map((m) => m[1])).toEqual(['1', '3']);
    expect(html).toContain('user=1&#38;user=3');
    expect(html).not.toContain('<b>1');
  });

  it('totals per person', () => {
    const r = (name: string, date: string, worked: number) => ({ date, name, login: '', logoff: '', breakMin: 0, worked, auto: false });
    expect(totals([r('A', 'd1', 60), r('B', 'd1', 30), r('A', 'd1', 30), r('A', 'd2', 10)])).toEqual([
      { name: 'A', minutes: 100, shifts: 3, days: 2 },
      { name: 'B', minutes: 30, shifts: 1, days: 1 },
    ]);
  });
});
