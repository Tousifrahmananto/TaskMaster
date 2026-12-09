import { Env, verifyDiscord, getGuild } from './discord';
import { handleInteraction } from './commands';
import { verifyGithub } from './github';
import { handleGithub } from './webhook';
import { runCron } from './cron';
import { privacyHtml, termsHtml } from './pages';
import { handleDashboard } from './attendance';

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname, origin } = new URL(req.url);
    if (req.method !== 'POST') {
      // Short install link: /invite → Discord's add-bot page.
      // View Channels, Send Messages, Create Public Threads, Send Messages in Threads.
      if (pathname === '/invite') {
        return Response.redirect(`https://discord.com/oauth2/authorize?client_id=${env.DISCORD_APP_ID}&scope=bot+applications.commands&permissions=309237648384`, 302);
      }
      const dash = pathname.match(/^\/dash\/(\d{15,22})(\.csv)?$/);
      if (dash) return handleDashboard(env, dash[1], !!dash[2], new URL(req.url).searchParams);
      const html = pathname === '/privacy' ? privacyHtml : pathname === '/terms' ? termsHtml : null;
      if (html) return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      return new Response('SDO Shift Tracker is running.');
    }

    if (pathname === '/interactions') {
      const body = await req.text();
      const ok = await verifyDiscord(
        env.DISCORD_PUBLIC_KEY,
        req.headers.get('x-signature-ed25519') ?? '',
        req.headers.get('x-signature-timestamp') ?? '',
        body,
      );
      if (!ok) return new Response('bad signature', { status: 401 });
      return handleInteraction(JSON.parse(body), env, ctx, origin);
    }

    // Each server gets its own webhook URL and secret from /setup.
    const hook = pathname.match(/^\/github\/(\d{15,22})$/);
    if (hook) {
      const body = await req.text();
      const g = await getGuild(env, hook[1]);
      if (!g || !(await verifyGithub(g.webhook_secret, body, req.headers.get('x-hub-signature-256')))) {
        return new Response('bad signature', { status: 401 });
      }
      await handleGithub(env, g, req.headers.get('x-github-event'), JSON.parse(body));
      return new Response(null, { status: 204 });
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env));
  },
};
