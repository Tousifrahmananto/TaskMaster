// Registers slash commands globally, so every server that adds the bot gets them.
// Usage: npm run register   (reads IDs from wrangler.toml, asks for the bot token)
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const tomlVar = (name) => toml.match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, 'm'))?.[1];
const DISCORD_APP_ID = process.env.DISCORD_APP_ID ?? tomlVar('DISCORD_APP_ID');
const GUILD_ID = process.env.GUILD_ID ?? tomlVar('GUILD_ID');
let DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
if (!DISCORD_BOT_TOKEN) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  DISCORD_BOT_TOKEN = (await rl.question('Bot token: ')).trim();
  rl.close();
}
if (!DISCORD_APP_ID || !DISCORD_BOT_TOKEN) {
  throw new Error('Need DISCORD_APP_ID in wrangler.toml, and a bot token.');
}

const USER = 6, STRING = 3, INT = 4, BOOL = 5, SUB = 1, CHANNEL = 7, ROLE = 8;
const commands = [
  { name: 'login', description: 'Start your shift' },
  { name: 'logoff', description: 'End your shift and log hours' },
  { name: 'break', description: 'Pause your shift' },
  { name: 'resume', description: 'Come back from a break' },
  {
    name: 'linkgithub', description: 'Link your GitHub account (for CI/review pings)',
    options: [{ type: STRING, name: 'username', description: 'Your GitHub username', required: true, max_length: 39 }],
  },
  {
    name: 'setup', description: "Set this server's channels, lead role and repos (admins)",
    default_member_permissions: String(1 << 5), // Manage Server: hidden from everyone else
    options: [
      { type: CHANNEL, name: 'tasks_channel', description: 'Where tasks, reviews and reminders go', channel_types: [0] },
      { type: CHANNEL, name: 'feed_channel', description: 'Where GitHub activity goes', channel_types: [0] },
      { type: CHANNEL, name: 'attendance_channel', description: 'Login/logoff go to one thread per person here', channel_types: [0] },
      { type: ROLE, name: 'lead_role', description: 'Who can assign, review and see reports' },
      { type: STRING, name: 'repos', description: 'Comma-separated org/repo list', max_length: 500 },
      { type: STRING, name: 'timezone', description: 'UTC offset for deadlines, e.g. +06:00', max_length: 6 },
      { type: STRING, name: 'shift_end', description: 'When shifts end, e.g. 21:00', max_length: 5 },
      { type: INT, name: 'grace_minutes', description: 'Close forgotten shifts this long after shift end', min_value: 0, max_value: 240 },
      { type: STRING, name: 'github_token', description: "Read-only token for private repos ('clear' to remove)", max_length: 300 },
    ],
  },
  {
    name: 'assign', description: 'Assign a task (leads only)',
    options: [
      { type: USER, name: 'user', description: 'Who does it', required: true },
      { type: STRING, name: 'description', description: 'What to do', required: true, max_length: 1000 },
      { type: STRING, name: 'deadline', description: 'YYYY-MM-DD HH:mm', required: true },
    ],
  },
  {
    name: 'submit', description: 'Submit a finished task for review',
    options: [
      { type: INT, name: 'task_id', description: 'Task number', required: true, min_value: 1 },
      { type: STRING, name: 'note', description: 'Completion note or link', required: true, max_length: 1000 },
    ],
  },
  {
    name: 'status', description: 'Who is on shift and pending tasks',
    options: [{ type: USER, name: 'user', description: 'Only this member' }],
  },
  {
    name: 'report', description: 'Hours per member (leads only)',
    options: [{ type: INT, name: 'days', description: 'Look back this many days (default 7)', min_value: 1, max_value: 90 }],
  },
  {
    name: 'timesheet', description: 'Download shifts as a spreadsheet (leads only)',
    options: [
      { type: USER, name: 'user', description: 'Only this member' },
      ...[2, 3, 4, 5].map((n) => ({ type: USER, name: `user${n}`, description: 'And this member' })),
      { type: INT, name: 'days', description: 'Look back this many days (default 7)', min_value: 1, max_value: 366 },
      { type: BOOL, name: 'file', description: 'Also attach a spreadsheet (CSV) for Excel or Google Sheets' },
    ],
  },
  {
    name: 'dashboard', description: 'Private link to the attendance dashboard (leads only)',
    options: [{ type: BOOL, name: 'reset', description: 'Make a new link and turn the old one off' }],
  },
  {
    name: 'git', description: 'GitHub lookups',
    options: [
      {
        type: SUB, name: 'commits', description: 'Recent commits on a branch',
        options: [
          { type: STRING, name: 'repo', description: 'Repo (default: first tracked)', autocomplete: true },
          { type: STRING, name: 'branch', description: 'Branch (default: repo default)' },
          { type: INT, name: 'count', description: 'How many (default 5)', min_value: 1, max_value: 20 },
        ],
      },
      {
        type: SUB, name: 'pr', description: 'Details of one PR',
        options: [
          { type: INT, name: 'number', description: 'PR number', required: true, min_value: 1 },
          { type: STRING, name: 'repo', description: 'Repo (default: first tracked)', autocomplete: true },
        ],
      },
      {
        type: SUB, name: 'prs', description: 'Open PRs',
        options: [{ type: STRING, name: 'repo', description: 'Repo (default: all tracked)', autocomplete: true }],
      },
    ],
  },
].map((c) => ({ ...c, contexts: [0] })); // guild only

const api = (path, body) => fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}${path}`, {
  method: 'PUT',
  headers: { authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const res = await api('/commands', commands);
console.log(res.ok ? `Registered ${commands.length} commands for every server.` : `Failed ${res.status}: ${await res.text()}`);
if (!res.ok) process.exitCode = 1;
// Remove the old per-server copies, or that server would show every command twice.
else if (GUILD_ID) {
  const old = await api(`/guilds/${GUILD_ID}/commands`, []);
  console.log(old.ok ? `Cleared old commands from server ${GUILD_ID}.` : `Could not clear old server commands: ${old.status}`);
}
