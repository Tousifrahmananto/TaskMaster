// Registers slash commands in one guild (instant updates).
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
if (!DISCORD_APP_ID || !DISCORD_BOT_TOKEN || !GUILD_ID) {
  throw new Error('Need DISCORD_APP_ID and GUILD_ID in wrangler.toml, and a bot token.');
}

const USER = 6, STRING = 3, INT = 4, SUB = 1;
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

const res = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}/guilds/${GUILD_ID}/commands`, {
  method: 'PUT',
  headers: { authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify(commands),
});
console.log(res.ok ? `Registered ${commands.length} commands.` : `Failed ${res.status}: ${await res.text()}`);
if (!res.ok) process.exitCode = 1;
