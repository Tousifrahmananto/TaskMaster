import { Guild, hexToBytes, ts } from './discord';

const firstLine = (s: string) => s.split('\n')[0].slice(0, 100);

export const repoList = (g: Pick<Guild, 'repos'> | null) => (g?.repos ?? '').split(',').map((r) => r.trim()).filter(Boolean);

/** Only repos this server tracks can be queried, whatever the token can see. */
export function pickRepo(g: Pick<Guild, 'repos'> | null, input?: string): string {
  const repos = repoList(g);
  if (!repos.length) throw new Error('This server tracks no repos yet. An admin can add them with /setup repos:org/repo');
  if (!input) return repos[0];
  const hit = repos.find((r) => r.toLowerCase() === input.toLowerCase());
  if (!hit) throw new Error(`Unknown repo \`${input}\`. Tracked: ${repos.join(', ')}`);
  return hit;
}

async function gh(token: string | undefined, repo: string, path: string) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      accept: 'application/vnd.github+json',
      'user-agent': 'sdo-shift-tracker',
    },
  });
  if (res.status === 404) throw new Error('Not found on GitHub (check the repo / branch / PR number, and that the token can read the repo).');
  if (!res.ok) throw new Error(`GitHub returned ${res.status}.`);
  return res.json<any>();
}

export async function gitCommits(token: string | undefined, g: Guild | null, repoIn: string | undefined, branch: string | undefined, count: number) {
  const repo = pickRepo(g, repoIn);
  const q = branch ? `sha=${encodeURIComponent(branch)}&` : ''; // no sha = default branch
  const list: any[] = await gh(token, repo, `/commits?${q}per_page=${count}`);
  const lines = list.map((c) =>
    `• [\`${c.sha.slice(0, 7)}\`](<${c.html_url}>) ${firstLine(c.commit.message)} — ${c.author?.login ?? c.commit.author.name} ${ts(c.commit.author.date, 'R')}`);
  return `**Latest ${lines.length} commit(s) on \`${branch ?? 'default branch'}\` — ${repo}**\n${lines.join('\n') || '_none_'}`;
}

export async function gitPr(token: string | undefined, g: Guild | null, repoIn: string | undefined, n: number) {
  const repo = pickRepo(g, repoIn);
  const [pr, reviews]: [any, any[]] = await Promise.all([gh(token, repo, `/pulls/${n}`), gh(token, repo, `/pulls/${n}/reviews`)]);
  const state = pr.merged ? '🟣 merged' : pr.state === 'closed' ? '⚪ closed' : pr.draft ? '📝 draft' : '🟢 open';
  // Latest non-comment review per reviewer
  const latest = new Map<string, string>();
  for (const r of reviews) if (r.state !== 'COMMENTED') latest.set(r.user.login, r.state);
  const rv = [...latest].map(([u, s]) => `${s === 'APPROVED' ? '✅' : s === 'CHANGES_REQUESTED' ? '🔁' : '•'} ${u}`).join(', ');
  return [
    `**${repo} PR #${pr.number}: ${pr.title}** — ${state}`,
    `by ${pr.user.login} · \`${pr.head.ref}\` → \`${pr.base.ref}\` · ${pr.changed_files} file(s), +${pr.additions} −${pr.deletions}`,
    `Reviews: ${rv || '_none yet_'}`,
    `<${pr.html_url}>`,
  ].join('\n');
}

export async function gitPrs(token: string | undefined, g: Guild | null, repoIn: string | undefined) {
  const repos = repoIn ? [pickRepo(g, repoIn)] : repoList(g);
  if (!repos.length) pickRepo(g); // throws the "no repos" message
  const all = await Promise.all(repos.map(async (repo) => {
    const list: any[] = await gh(token, repo, '/pulls?state=open&per_page=20');
    const lines = list.map((p) =>
      `• [#${p.number}](<${p.html_url}>) ${p.title}${p.draft ? ' (draft)' : ''} — ${p.user.login}, \`${p.head.ref}\` ${ts(p.created_at, 'R')}`);
    return `**${repo} — ${lines.length} open PR(s)**\n${lines.join('\n') || '_none_'}`;
  }));
  return all.join('\n\n');
}

export async function verifyGithub(secret: string, body: string, header: string | null) {
  if (!header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, hexToBytes(header.slice(7)), new TextEncoder().encode(body));
}

/** Task IDs mentioned as "task-12", "task_12", "Task 12", "task #12" (PR title or branch). */
export const taskRefs = (text: string) =>
  [...new Set([...text.matchAll(/\btask[-_ ]?#?(\d+)\b/gi)].map((m) => Number(m[1])))];

/** GitHub login whose Discord account should be pinged for this event, if any. */
export function pingLogin(event: string | null, p: any): string | null {
  if (event === 'workflow_run' && p.action === 'completed' && p.workflow_run?.conclusion === 'failure') return p.workflow_run.actor?.login ?? null;
  if (event === 'pull_request_review' && p.review?.state === 'changes_requested') return p.pull_request?.user?.login ?? null;
  return null;
}

/** Turn a webhook event into a #dev-feed message, or null to ignore it. */
export function formatEvent(event: string | null, p: any): string | null {
  const repo = p.repository?.full_name;
  if (event === 'push') {
    if (!p.commits?.length || !String(p.ref).startsWith('refs/heads/')) return null;
    const branch = p.ref.slice('refs/heads/'.length);
    const shown = p.commits.slice(0, 10).map((c: any) =>
      `• [\`${c.id.slice(0, 7)}\`](<${c.url}>) ${firstLine(c.message)} — ${c.author?.username ?? c.author?.name}`);
    const more = p.commits.length > 10 ? `\n…and ${p.commits.length - 10} more` : '';
    return `🔨 **${p.pusher?.name}** pushed ${p.commits.length} commit(s) to \`${branch}\` in ${repo} — [compare](<${p.compare}>)\n${shown.join('\n')}${more}`;
  }
  if (event === 'pull_request') {
    const pr = p.pull_request;
    const label: Record<string, string> = {
      opened: pr.draft ? '📝 draft opened' : '🟢 opened',
      reopened: '🟢 reopened',
      ready_for_review: '👀 ready for review',
      closed: pr.merged ? '🟣 merged' : '⚪ closed',
    };
    if (!label[p.action]) return null;
    return `${label[p.action]} — **${repo} PR #${pr.number}: ${pr.title}** by ${pr.user.login} (\`${pr.head.ref}\` → \`${pr.base.ref}\`)\n<${pr.html_url}>`;
  }
  if (event === 'pull_request_review' && p.action === 'submitted') {
    const s = p.review.state;
    if (s !== 'approved' && s !== 'changes_requested') return null;
    const verb = s === 'approved' ? '✅ approved' : '🔁 requested changes on';
    return `**${p.review.user.login}** ${verb} ${repo} PR #${p.pull_request.number}: ${p.pull_request.title}\n<${p.review.html_url}>`;
  }
  if (event === 'workflow_run' && p.action === 'completed' && p.workflow_run.conclusion === 'failure') {
    const r = p.workflow_run;
    return `❌ **CI failed** — ${r.name} on \`${r.head_branch}\` in ${repo} (by ${r.actor?.login}): ${firstLine(r.head_commit?.message ?? '')}\n<${r.html_url}>`;
  }
  return null;
}
