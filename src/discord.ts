export interface Env {
  DB: D1Database;
  TASKS_CHANNEL_ID: string;
  DEV_FEED_CHANNEL_ID: string;
  LEAD_ROLE_ID: string;
  GITHUB_REPOS: string; // "org/a,org/b" — first is the default
  TZ_OFFSET: string;
  SHIFT_END: string; // "21:00" team time
  AUTO_CLOSE_GRACE_MIN: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APP_ID: string;
  DISCORD_BOT_TOKEN: string;
  GITHUB_TOKEN: string;
  GITHUB_WEBHOOK_SECRET: string;
}

export type Task = {
  id: number;
  assignee_id: string;
  assigner_id: string;
  description: string;
  deadline: string;
  status: 'open' | 'submitted' | 'changes_requested' | 'approved';
  submission_note: string | null;
  pr_url: string | null;
};

export type Shift = {
  id: number;
  user_id: string;
  start_at: string;
  break_start: string | null;
  break_minutes: number;
};

const API = 'https://discord.com/api/v10';
const enc = new TextEncoder();

export const hexToBytes = (hex: string) =>
  new Uint8Array((hex.match(/../g) ?? []).map((b) => parseInt(b, 16)));

export async function verifyDiscord(publicKey: string, signature: string, timestamp: string, body: string) {
  if (!signature || !timestamp) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hexToBytes(signature), enc.encode(timestamp + body));
  } catch {
    return false;
  }
}

export const json = (obj: unknown) =>
  new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } });

export const clip = (s: string, n = 2000) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Interaction reply. Replies never ping; pings go through postMessage. */
export const reply = (content: string, ephemeral = false) =>
  json({ type: 4, data: { content: clip(content), flags: ephemeral ? 64 : 0, allowed_mentions: { parse: [] } } });

export const ts = (iso: string, style = 'f') => `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;

async function api(env: Env, method: string, path: string, body?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Discord ${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json<any>();
}

export function postMessage(env: Env, channelId: string, body: Record<string, unknown>) {
  return api(env, 'POST', `/channels/${channelId}/messages`, {
    allowed_mentions: { parse: ['users'] },
    ...body,
    content: clip(String(body.content ?? '')),
  }) as Promise<{ id: string }>;
}

/** Fill in a deferred (type 5) reply. */
export const editOriginal = (env: Env, token: string, content: string) =>
  api(env, 'PATCH', `/webhooks/${env.DISCORD_APP_ID}/${token}/messages/@original`, {
    content: clip(content),
    allowed_mentions: { parse: [] },
  });
