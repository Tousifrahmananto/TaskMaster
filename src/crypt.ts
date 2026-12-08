import type { Env, Guild } from './discord';

const enc = new TextEncoder();
const aesKey = async (secret: string) =>
  crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const randomHex = (bytes = 16) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** AES-GCM; output is base64(iv | ciphertext). */
export async function encrypt(secret: string, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(plain)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64(out);
}

export async function decrypt(secret: string, data: string) {
  const raw = unb64(data);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await aesKey(secret), raw.slice(12));
  return new TextDecoder().decode(pt);
}

/** The server's own GitHub token if it saved one, else the bot's default (may be none: public repos still work). */
export async function githubToken(env: Env, g: Guild | null): Promise<string | undefined> {
  if (g?.gh_token_enc && env.ENCRYPTION_KEY) {
    try {
      return await decrypt(env.ENCRYPTION_KEY, g.gh_token_enc);
    } catch {
      // key changed since it was saved: fall through to the default
    }
  }
  return env.GITHUB_TOKEN || undefined;
}
