<p align="center">
  <img src="assets/logo-1024.png" alt="The task master logo: three transit lines bending into a check mark" width="128">
</p>

<h1 align="center">The task master</h1>

<p align="center">
  Shift tracking, task reviews and GitHub activity for dev teams, all inside Discord.<br>
  <a href="https://taskmaster.tousifrahmananto.me/invite"><b>Add to Discord</b></a> ·
  <a href="#2-set-up-your-server">Server setup</a> ·
  <a href="#5-host-your-own-copy">Host your own copy</a> ·
  <a href="https://taskmaster.tousifrahmananto.me/privacy">Privacy</a> ·
  <a href="https://taskmaster.tousifrahmananto.me/terms">Terms</a>
</p>

---

## What it does

| | |
|---|---|
| **Shifts** | `/login`, `/break`, `/resume`, `/logoff` record who is working and for how long. Break time isn't counted. If someone forgets to log off, the shift closes itself after the shift end time. |
| **Tasks and review** | Leads `/assign` tasks with a deadline. Developers `/submit` them with a note or link. Leads then click **Approve** or **Request changes**. Reminders go out 24 hours before a deadline and again when it's overdue. |
| **GitHub** | Pushes, pull requests, reviews and failed CI runs are posted to a feed channel. `/git` looks up commits and PRs. A PR with `task-12` in its title or branch is linked to task 12, and merging it sends the task for review. |
| **Reports** | `/status` shows who's on shift and which tasks are pending. `/report` shows hours worked and tasks approved per person. `/timesheet` downloads shifts as a spreadsheet, and `/dashboard` gives leads a private web page with every login and logoff. |

Any number of Discord servers can use the bot. Each server has its own settings, channels and data.

**Contents**
1. [Add the bot to your server](#1-add-the-bot-to-your-server)
2. [Set up your server](#2-set-up-your-server)
3. [Connect GitHub (optional)](#3-connect-github-optional)
4. [Daily use](#4-daily-use)
5. [Host your own copy](#5-host-your-own-copy) (or [let an AI agent do it](#let-an-ai-coding-agent-do-it))
6. [Updating](#6-updating)
7. [Troubleshooting](#7-troubleshooting)
8. [How it works](#8-how-it-works)

---

## 1. Add the bot to your server

You need the **Manage Server** permission on the server.

1. Open **https://taskmaster.tousifrahmananto.me/invite**.
2. Pick your server and click **Authorize**.
3. **The task master** appears in the member list. It shows as offline, which is normal: it only wakes up when someone uses a command.

The bot asks for two permissions: **View Channels** and **Send Messages**.

## 2. Set up your server

Only members with **Manage Server** can see and run `/setup`. Everyone else's commands wait until it's done.

1. Create two text channels if you don't have them yet, for example **#tasks** and **#dev-feed**.
2. Create a role for your team leads, for example **Lead**, and give it to the people who assign and review work.
3. In any channel, type `/setup` and fill in the options:

   | Option | What to pick | Example |
   |---|---|---|
   | `tasks_channel` | Where tasks, reviews and reminders are posted | `#tasks` |
   | `feed_channel` | Where GitHub activity is posted | `#dev-feed` |
   | `attendance_channel` | Optional. Each person gets their own thread here, and their /login, /break, /resume and /logoff go into it. The bot needs Create Public Threads and Send Messages in Threads in this channel | `#login-logoff` |
   | `lead_role` | Who can assign, review and see reports | `@Lead` |
   | `timezone` | UTC offset that deadlines are typed in | `+06:00` |
   | `shift_end` | When the working day ends | `21:00` |
   | `grace_minutes` | How long after `shift_end` a forgotten shift is closed | `60` |
   | `repos` | GitHub repos to follow, comma-separated | `my-org/api, my-org/web` |
   | `github_token` | Read-only token for private repos (see step 3) | |

4. The bot replies with your server's settings, visible only to you. Run `/setup` again at any time to change one option. Options you leave out keep their current values.

> If you skip `timezone`, `shift_end` or `grace_minutes`, the bot's defaults apply: `+06:00`, `21:00` and `60`.

Make sure the bot can **view and send messages** in both channels. Check this if a channel is private or has custom permissions.

## 3. Connect GitHub (optional)

### 3a. Choose the repos
```
/setup repos: my-org/api, my-org/web
```
`/git` only looks up these repos, up to 10 per server.

### 3b. Give the bot read access (private repos only)
Public repos work without a token. For private repos:

1. On GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Under **Repository access**, choose **Only select repositories** and pick your repos.
3. Under **Permissions → Repository permissions**, set **Contents**, **Pull requests**, **Actions** and **Metadata** to **Read-only**.
4. Generate the token, then save it in Discord. The bot stores it encrypted, and the reply never shows it.
   ```
   /setup github_token: github_pat_...
   ```
   To remove it later: `/setup github_token: clear`

### 3c. Add the webhook (feed channel and PR linking)
1. Run `/setup` with no options. The reply shows your server's **Payload URL** and **Secret**.
2. In each repo, go to **Settings → Webhooks → Add webhook**. Or add one org-wide webhook under **Org settings → Webhooks**.
   - **Payload URL**: the one `/setup` showed, ending in `/github/<your server ID>`
   - **Content type**: `application/json`
   - **Secret**: the one `/setup` showed
   - **Which events?** → *Let me select individual events* → tick **Pushes**, **Pull requests**, **Pull request reviews** and **Workflow runs**
3. Click **Add webhook**. GitHub sends a test ping, which should get a green tick ✔.

### 3d. Link your GitHub account (each person)
```
/linkgithub username: your-github-name
```
After that, the bot pings you in the feed channel when your CI run fails or someone requests changes on your PR.

## 4. Daily use

### Commands

| Command | Who | What it does |
|---|---|---|
| `/login` | Everyone | Start your shift. |
| `/break`, `/resume` | Everyone | Pause and restart your shift clock. |
| `/logoff` | Everyone | End your shift. Shows the hours worked, with breaks taken out. |
| `/status [user]` | Everyone | Who's on shift now, and pending tasks (overdue ones are marked). |
| `/submit task_id note` | Assignee | Hand in your task with a note or link. Posts a review request. |
| `/assign user description deadline` | Lead | Create a task. Deadline format: `2026-12-31 17:00`. |
| *Approve* / *Request changes* | Lead | Buttons on the review request. Request changes asks for a note, reopens the task, and pings the assignee. |
| `/report [days]` | Lead | Hours, shifts, auto-closed shifts and approved tasks per person. Default 7 days, up to 90. |
| `/timesheet [user … user5] [days] [file]` | Lead | A table of shifts with totals per person. Pick up to five people, or none for everyone. `file:True` also attaches a CSV for Excel or Google Sheets. Default 7 days. |
| `/dashboard [reset]` | Lead | A private link to a web page listing every shift, with date and person filters, totals and a CSV download. `reset:True` turns the old link off. |
| `/git commits [repo] [branch] [count]` | Everyone | Latest commits. |
| `/git pr number [repo]` | Everyone | One PR: state, branches, size, reviews. |
| `/git prs [repo]` | Everyone | Open PRs across your repos. |
| `/linkgithub username` | Everyone | Link your GitHub account for pings. |
| `/setup ...` | Admins | Server settings (see step 2). |

### A task's life
```
/assign  →  📋 posted in #tasks, assignee pinged
         →  ⏳ reminder 24 h before the deadline, ⚠️ another when overdue
/submit  →  📬 review request with [Approve] [Request changes], lead pinged
         →  ✅ approved: done
         →  🔁 changes requested: assignee pinged with the note → fix → /submit again
```
Put `task-12` in a PR title or branch name (`feature/task-12-login`) to link the PR to task 12. When that PR is merged, the task is submitted for review automatically.

### Shifts
- Logging in twice is refused, so you can't have two shifts open at once.
- A shift still open `grace_minutes` after `shift_end` is closed and counted **up to `shift_end`**. The person is pinged, and `/report` marks the shift as auto-closed. To be paid for overtime, `/logoff` yourself.

---

## 5. Host your own copy

This runs the bot on **your own** Cloudflare account under **your own** Discord app. Everything fits in Cloudflare's free plan.

### Let an AI coding agent do it

If you use a coding agent that can run terminal commands (Claude Code, Cursor, Codex, Copilot agent mode and so on), copy the prompt below and paste it in. The agent does the terminal work. It pauses when you need to click something in a browser, and when you need to type the bot token into your own terminal. The token never passes through the chat.

<details>
<summary><b>Copy this prompt</b></summary>

````text
Set up and deploy my own copy of "The task master" Discord bot from
https://github.com/Tousifrahmananto/TaskMaster on my Cloudflare account,
following the "Host your own copy" section of its README.

Rules:
- Never ask me to paste the Discord bot token, GitHub tokens or any other
  secret into this chat. When a secret is needed, give me the exact command
  and let me run it in my own terminal.
- Never commit secrets. The only file you create is wrangler.toml, which is
  git-ignored. Don't change any other file.
- If a step fails, check the README's Troubleshooting table, then tell me
  what failed and what you think the fix is before trying anything risky.
- Use PowerShell commands on Windows and bash on macOS/Linux.

Steps:
1. Check that Node.js 20+ and git are installed. Clone the repo, cd into it,
   and run `npm install`.
2. Run `npx wrangler whoami`. If I'm not logged in, run `npx wrangler login`
   and wait while I click Allow in the browser.
3. Ask me for my Discord app's Application ID and Public Key, from the
   Developer Portal → my app → General Information. These are public, so
   they're fine to share in chat. If I don't have an app yet, walk me through
   README step 2: create the app, reset the bot token and keep it private,
   turn "Requires OAuth2 Code Grant" OFF, and turn "Public Bot" ON.
4. Run `npx wrangler d1 create sdo-shift-tracker` and read the database_id
   it prints.
5. Copy wrangler.example.toml to wrangler.toml (it's git-ignored) and fill in:
   - database_id: the new ID
   - DISCORD_APP_ID and DISCORD_PUBLIC_KEY: my values
   - only if I want my own domain that's already on Cloudflare: uncomment
     the `routes` line, set its pattern to that hostname, and keep
     `workers_dev = true`
   Keep the database name `sdo-shift-tracker`.
6. Run `npm test`, then `npm run db:remote` to create the tables.
7. Tell me to run these myself, and wait until I say they're done:
     npx wrangler secret put DISCORD_BOT_TOKEN   (I paste my bot token)
   and, to set a random encryption key without anyone seeing it:
     Windows: [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') | npx wrangler secret put ENCRYPTION_KEY
     macOS/Linux: openssl rand -hex 32 | npx wrangler secret put ENCRYPTION_KEY
   Then run `npx wrangler secret list` to confirm both names exist.
8. Run `npm run deploy` and note my address (workers.dev or my domain).
   Wait up to 3 minutes for it to come online, then check:
   - GET  <address>/              returns "SDO Shift Tracker is running."
   - POST <address>/interactions  with an empty body returns 401
   - GET  <address>/invite        redirects (302) to discord.com
9. Tell me to paste these into Developer Portal → General Information and
   click Save Changes:
     Interactions Endpoint URL: <address>/interactions
     Terms of Service URL:      <address>/terms
     Privacy Policy URL:        <address>/privacy
   If saving the endpoint fails, re-check DISCORD_PUBLIC_KEY.
10. Tell me to run `npm run register` in my own terminal and paste the bot
    token when it asks. It should print "Registered 11 commands for every server."
11. Finish by giving me:
    - my invite link: <address>/invite
    - the next step: in my server, run /setup and pick tasks_channel,
      feed_channel and lead_role (README section 2)
    - a one-line summary of everything you changed
````

</details>

### What you need
- A [Cloudflare](https://dash.cloudflare.com/sign-up) account (free)
- A [Discord](https://discord.com) account and a server where you have **Manage Server**
- [Node.js](https://nodejs.org) 20 or newer, and [Git](https://git-scm.com)

### Step 1: Get the code
```powershell
git clone https://github.com/Tousifrahmananto/TaskMaster.git
```
```powershell
cd TaskMaster
```
```powershell
npm install
```

### Step 2: Create the Discord app
1. Open the [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**, give it a name, and accept the terms.
2. On **General Information**, copy the **Application ID** and the **Public Key**.
3. Open **Bot**:
   - Click **Reset Token**, copy the token, and keep it private. You'll paste it in steps 5 and 8.
   - Turn **Public Bot** on if other servers should be able to add it.
   - Turn **Requires OAuth2 Code Grant** **off**. If it's on, invites fail with "Integration requires code grant".
4. Optionally, upload `assets/logo-1024.png` as the **App Icon** on **General Information**.

### Step 3: Log in to Cloudflare
```powershell
npx wrangler login
```
A browser window opens. Click **Allow**.

### Step 4: Create the database and edit the config
1. Create the database:
   ```powershell
   npx wrangler d1 create sdo-shift-tracker
   ```
   Copy the `database_id` it prints.
2. Make your own config from the template. `wrangler.toml` is git-ignored, so your IDs stay on your machine.
   ```powershell
   Copy-Item wrangler.example.toml wrangler.toml
   ```
   On macOS or Linux, use `cp wrangler.example.toml wrangler.toml` instead.
3. Open `wrangler.toml` and replace each `REPLACE_ME`:
   - `database_id`: the ID you just copied
   - `DISCORD_APP_ID` and `DISCORD_PUBLIC_KEY`: from step 2
   - Optionally, change the defaults `TZ_OFFSET`, `SHIFT_END` and `AUTO_CLOSE_GRACE_MIN`.
4. Create the tables:
   ```powershell
   npm run db:remote
   ```
   Keep the database name `sdo-shift-tracker`: the `db:*` scripts in `package.json` use it.

### Step 5: Add the secrets
Secrets are stored encrypted in Cloudflare, never in the code.

1. **Bot token** (required): paste the token from step 2 when asked.
   ```powershell
   npx wrangler secret put DISCORD_BOT_TOKEN
   ```
2. **Encryption key** (required for servers to save GitHub tokens): this sets a random value; you never need to see it.
   ```powershell
   [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') | npx wrangler secret put ENCRYPTION_KEY
   ```
   On macOS or Linux, use `openssl rand -hex 32 | npx wrangler secret put ENCRYPTION_KEY` instead.
3. **Default GitHub token** (optional): used by servers that haven't saved their own.
   ```powershell
   npx wrangler secret put GITHUB_TOKEN
   ```

### Step 6: Deploy
```powershell
npm run deploy
```
It prints your address, for example `https://sdo-shift-tracker.<you>.workers.dev`. A new address can take a couple of minutes to start working.

### Step 7: Connect Discord to your deployment
In the Developer Portal, open **General Information** and set:

| Field | Value |
|---|---|
| Interactions Endpoint URL | `https://<your address>/interactions` |
| Terms of Service URL | `https://<your address>/terms` |
| Privacy Policy URL | `https://<your address>/privacy` |

Click **Save Changes**. Discord tests the endpoint right away. If it saves without an error, the bot is connected.

### Step 8: Register the slash commands
```powershell
npm run register
```
Paste the bot token when asked. You should see `Registered 11 commands for every server.` New commands can take a few minutes to appear. If they don't, restart Discord with Ctrl+R.

### Step 9: Invite the bot
Open `https://<your address>/invite` and add the bot to your server. Then follow [Set up your server](#2-set-up-your-server).

### Step 10 (optional): Use your own domain
If your domain is on Cloudflare, uncomment the `routes` line in `wrangler.toml` and set your hostname:
```toml
workers_dev = true
routes = [{ pattern = "bot.example.com", custom_domain = true }]
```
Then deploy again with `npm run deploy`, and update the three URLs from step 7 to the new domain. Keep `workers_dev = true` until Discord points at the new domain. Adding a custom domain switches the `workers.dev` address off otherwise.

---

## 6. Updating

```powershell
git pull
```
```powershell
npm install
```
```powershell
npm test
```
```powershell
npm run deploy
```
- If the slash commands changed (`scripts/register.mjs`), run `npm run register` again.
- If `schema.sql` added new tables, `npm run db:remote` is safe to run again because every statement uses `IF NOT EXISTS`. Columns added to existing tables need an `ALTER TABLE`, which will be described in the release notes.

## 7. Troubleshooting

| Problem | Cause and fix |
|---|---|
| **"The application did not respond"** | The bot hit an error. Run `npx wrangler tail`, use the command again, and read the error. |
| Endpoint URL won't save in the portal | The deployment isn't reachable yet (wait a minute), or `DISCORD_PUBLIC_KEY` in `wrangler.toml` isn't this app's key. Fix it and run `npm run deploy`. |
| "Integration requires code grant" when inviting | Turn **Requires OAuth2 Code Grant** off on the **Bot** page. |
| `npm run register` says *Unknown Application* | `DISCORD_APP_ID` doesn't match the app the token belongs to. Use the Application ID from that app's **General Information** page. |
| Commands don't show up | Run `npm run register`, then restart Discord (Ctrl+R). Global commands can take a few minutes. |
| Every command shows twice | Old per-server copies still exist. Uncomment `GUILD_ID` in `wrangler.toml`, set it to that server's ID, and run `npm run register` once; it clears them. |
| "This server isn't set up yet" | An admin needs to run `/setup` with `tasks_channel` and `lead_role`. |
| "Only team leads can do that" | Give the person the role chosen in `/setup lead_role`. |
| Bot replies, but nothing appears in #tasks or #dev-feed | The bot can't see or post in that channel. Check the channel's permissions for the bot. |
| `/git` says *Not found on GitHub* | The repo name is wrong, or it's private and no token can read it (see [3b](#3b-give-the-bot-read-access-private-repos-only)). |
| GitHub webhook shows a red ✖ with 401 | The webhook secret doesn't match. Run `/setup` again and copy the secret exactly. |
| `workers.dev` address returns 404 | A custom domain was added without `workers_dev = true`. Add it and redeploy. |

## 8. How it works

```
Discord ──commands, button clicks──▶ ┌──────────────────────┐ ──reads/writes──▶ Cloudflare D1
GitHub  ──webhooks (/github/<id>)──▶ │  Cloudflare Worker   │                  (shifts, tasks,
Timer   ──every 15 minutes─────────▶ └──────────────────────┘                   servers, users)
                                               │
                                               └──messages, pings──▶ Discord channels
```

- **No always-on server.** Discord sends each command to the Worker over HTTPS (the "Interactions Endpoint"), so nothing has to stay connected.
- **Every request is verified.** Requests from Discord are checked with Ed25519 against the app's public key. Each GitHub webhook is checked with HMAC-SHA256 against that server's own secret.
- **Per-server data.** Every shift and task belongs to one server, and commands only ever see their own server's records. GitHub tokens saved with `/setup` are encrypted with AES-GCM.
- **Timer.** Every 15 minutes the Worker sends deadline reminders and closes forgotten shifts.

### Project layout
```
src/
  index.ts      routes: /interactions, /github/<server>, /invite, /privacy, /terms, timer
  commands.ts   every slash command, review buttons, /setup
  cron.ts       deadline reminders and closing forgotten shifts
  github.ts     GitHub lookups, webhook messages, task-12 detection
  webhook.ts    posts GitHub events and links PRs to tasks
  discord.ts    signature check, Discord API helpers, shared types
  crypt.ts      token encryption, random secrets
  time.ts       deadlines, timezones, hours and breaks
  pages.ts      privacy policy and terms pages
scripts/register.mjs   registers the slash commands
schema.sql             database tables
wrangler.example.toml  config template → copy to wrangler.toml (git-ignored)
test/logic.test.ts     unit tests
```

### What it stores
| Table | Contents |
|---|---|
| `guilds` | Each server's `/setup` settings, webhook secret and encrypted GitHub token |
| `shifts` | Server, user ID, start and end, breaks, minutes worked, auto-closed flag |
| `tasks` | Server, assignee, assigner, description, deadline, status, notes, review, linked PR, reminder flags |
| `github_users` | Discord user ID ↔ GitHub username (from `/linkgithub`) |

It stores Discord **IDs**, not names or messages. See the [Privacy Policy](https://taskmaster.tousifrahmananto.me/privacy).

### Free-tier room
| Resource | Cloudflare free limit | A 10-person team uses about |
|---|---|---|
| Worker requests | 100,000 / day | under 1,000 / day |
| D1 reads | 5 million / day | under 20,000 / day |
| D1 storage | 5 GB | under 10 MB / year |

### Development
```powershell
npm test
```
```powershell
npm run typecheck
```
```powershell
npm run dev
```
`npm run dev` runs the Worker locally. Run `npm run db:local` first to create the local tables. Discord can't reach your computer directly, so test the commands against the deployed bot.
