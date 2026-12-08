# The task master (SDO Shift Tracker)

A Discord bot for dev teams. It covers shifts, tasks with lead review, and a GitHub push/PR/CI feed. It runs free on Cloudflare Workers with a D1 database. Any number of servers can add it, and each one has its own settings and data.

## Commands
- `/setup` (admins with Manage Server): pick this server's tasks channel, dev-feed channel, lead role, repos, timezone and shift end. It also gives you the GitHub webhook URL and secret for this server. Run it again at any time to change something.
- `/login`, `/logoff`: start and end a shift. Logging off shows the hours worked, with breaks taken out.
- `/break`, `/resume`: pause a shift.
- Forgotten shifts close themselves `grace_minutes` (default 60) after the shift end time and count up to the shift end. They show as auto-closed in `/report`.
- Deadline reminders go out 24h before a deadline and again when it's overdue.
- `/assign user description deadline` (leads): creates a task and pings the user in the tasks channel.
- `/submit task_id note`: sends a task for review. The review message has **Approve** and **Request changes** buttons; only leads can click them.
- `/status [user]`: who is on shift now, and pending tasks.
- `/report [days]` (leads): hours and approved tasks per member.
- `/git commits|pr|prs [repo]`: look up this server's repos. The repo option autocompletes.
- `/linkgithub username`: link your GitHub account so you get pinged for your own CI failures and for change requests on your PRs.
- PR linking: put `task-12` in a PR title or branch name and the PR gets attached to task 12. When the PR is merged, the task goes to review automatically.
- GitHub webhook: posts pushes, PRs, reviews and CI failures to the dev-feed channel.

## Adding the bot to a server
1. Open the invite link: `https://discord.com/oauth2/authorize?client_id=<APP_ID>&scope=bot+applications.commands&permissions=3072`
2. An admin runs `/setup` and picks the channels and lead role.
3. Optional, for GitHub: run `/setup repos:org/repo`, then add the webhook URL and secret it prints to each repo (Settings → Webhooks). For private repos, also save a read-only token with `/setup github_token:...`.

## Hosting it yourself (one time)
1. **Discord app**: create one at https://discord.com/developers/applications and add a bot. Turn **Public Bot** on and **Requires OAuth2 Code Grant** off.
2. **Install and log in**:
   ```powershell
   npm install
   ```
   ```powershell
   npx wrangler login
   ```
3. **Database**: run the first command, paste the `database_id` it prints into `wrangler.toml`, then run the second.
   ```powershell
   npx wrangler d1 create sdo-shift-tracker
   ```
   ```powershell
   npm run db:remote
   ```
4. **Config**: in `wrangler.toml`, set `DISCORD_APP_ID` and `DISCORD_PUBLIC_KEY`. You can also change the default `TZ_OFFSET`, `SHIFT_END` and `AUTO_CLOSE_GRACE_MIN`.
5. **Secrets**:
   - Run the first command below and paste the bot token.
   - Run the second; it sets `ENCRYPTION_KEY` to a random value. Servers need it to save their own GitHub tokens.
   - Optional: `npx wrangler secret put GITHUB_TOKEN` sets a default read-only token for servers that don't save their own.
   ```powershell
   npx wrangler secret put DISCORD_BOT_TOKEN
   ```
   ```powershell
   [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') | npx wrangler secret put ENCRYPTION_KEY
   ```
6. **Deploy**:
   ```powershell
   npm run deploy
   ```
   Then in the developer portal, set the **Interactions Endpoint URL** to `https://<your-worker>.workers.dev/interactions`. Set the Terms of Service and Privacy Policy URLs to `/terms` and `/privacy` on the same address.
7. **Register commands** (once, and again whenever the commands change). It asks for the bot token:
   ```powershell
   npm run register
   ```

## Dev
```powershell
npm test
```
```powershell
npm run typecheck
```
