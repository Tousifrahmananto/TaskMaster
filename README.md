# SDO Shift Tracker

A Discord bot for shifts, tasks with lead review, and a GitHub push/PR feed. It runs free on Cloudflare Workers with a D1 database.

## Commands
- `/login`, `/logoff`: start and end a shift. Logging off shows the hours worked, with breaks taken out.
- `/break`, `/resume`: pause a shift.
- Forgotten shifts close themselves an hour after `SHIFT_END` (9pm) and count up to 9pm. They show as auto-closed in `/report`.
- Deadline reminders go out 24h before a deadline and again when it's overdue.
- `/assign user description deadline` (leads): creates a task and pings the user in #tasks.
- `/submit task_id note`: sends a task for review. The review message has **Approve** and **Request changes** buttons; only leads can click them.
- `/status [user]`: who is on shift now, and pending tasks.
- `/report [days]` (leads): hours and approved tasks per member.
- `/git commits|pr|prs [repo]`: look up any repo in `GITHUB_REPOS`. The repo option autocompletes.
- `/linkgithub username`: link your GitHub account so you get pinged for your own CI failures and for change requests on your PRs.
- PR linking: put `task-12` in a PR title or branch name and the PR gets attached to task 12. When the PR is merged, the task goes to review automatically.
- GitHub webhook: posts pushes, PRs, reviews and CI failures to #dev-feed.

## One-time setup
1. **Discord app**: create one at https://discord.com/developers/applications. Note the *Application ID* and *Public Key*, and create a *Bot token*. Invite the bot with scopes `bot applications.commands` and the permissions *Send Messages* and *View Channel*.
2. **Install and log in**:
   ```powershell
   npm install
   ```
   ```powershell
   npx wrangler login
   ```
3. **Database**: run the command below, then paste the `database_id` it prints into `wrangler.toml`.
   ```powershell
   npx wrangler d1 create sdo-shift-tracker
   ```
   ```powershell
   npm run db:remote
   ```
4. **Config**: in `wrangler.toml`, fill in `TASKS_CHANNEL_ID`, `DEV_FEED_CHANNEL_ID`, `LEAD_ROLE_ID` and `GITHUB_REPOS` (comma-separated). Change `TZ_OFFSET` and `SHIFT_END` if needed. To copy IDs, turn on Developer Mode in Discord, then right-click → Copy ID.
5. **Secrets**: run this once for each of `DISCORD_BOT_TOKEN`, `GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET`.
   ```powershell
   npx wrangler secret put DISCORD_BOT_TOKEN
   ```
   For `GITHUB_TOKEN`, use a fine-grained token with read-only *Contents*, *Pull requests*, *Actions* and *Metadata* on every tracked repo. `GITHUB_WEBHOOK_SECRET` is any random string you choose.
6. **Deploy**:
   ```powershell
   npm run deploy
   ```
   Then in the Discord developer portal, set the **Interactions Endpoint URL** to `https://<your-worker>.workers.dev/interactions`.
7. **Register commands**:
   ```powershell
   npm run register
   ```
8. **GitHub webhook**: in each repo (or once at the org level), go to Settings → Webhooks → Add webhook.
   - URL: `https://<your-worker>.workers.dev/github`
   - Content type: `application/json`
   - Secret: the same value as `GITHUB_WEBHOOK_SECRET`
   - Events: *Pushes*, *Pull requests*, *Pull request reviews*, *Workflow runs*

## Dev
```powershell
npm test
```
```powershell
npm run typecheck
```
