const page = (title: string, body: string) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — The task master</title>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; max-width: 42rem; margin: 3rem auto; padding: 0 1.25rem; color: #1f2328; }
  h1 { font-size: 1.6rem; margin-bottom: .25rem; } h2 { font-size: 1.1rem; margin-top: 2rem; }
  .muted { color: #59636e; font-size: .9rem; } code { background: #f0f2f4; padding: 0 .3em; border-radius: 4px; }
</style></head>
<body><h1>${title}</h1><p class="muted">The task master (Discord bot) · Last updated 8 December 2026</p>${body}</body></html>`;

export const privacyHtml = page('Privacy Policy', `
<p>The task master is a Discord bot that teams add to their servers to record work shifts and tasks. Each server's data is kept separate and is only shown to that server: inside Discord, and on an attendance dashboard whose private link only the server's leads can get. This page explains what it stores and why.</p>

<h2>What we store</h2>
<ul>
  <li><strong>Discord user IDs and server display names</strong> of people who use the shift commands or are assigned tasks, so timesheets show names. We don't store avatars or messages.</li>
  <li><strong>Shifts:</strong> start and end times, break time, and hours worked, from <code>/login</code>, <code>/logoff</code>, <code>/break</code> and <code>/resume</code>.</li>
  <li><strong>Tasks:</strong> the description, deadline, status, completion note, the lead's review note, and any linked GitHub pull request.</li>
  <li><strong>GitHub usernames</strong> that members link with <code>/linkgithub</code>.</li>
  <li><strong>Server settings</strong> an admin picks with <code>/setup</code>: channels, lead role, repositories and time settings. A GitHub token saved there is stored encrypted and only used to read that server's repositories.</li>
</ul>

<h2>What we don't do</h2>
<p>We don't read your messages, sell or share data, show ads, or track you outside the commands you use. GitHub information (commits, pull requests, CI results) is read from the team's own repositories, only to show it in the team's Discord channels.</p>

<h2>Where it's kept</h2>
<p>Data is stored in a Cloudflare D1 database that belongs to the bot's operator. It is only used to run the bot's features for the team.</p>

<h2>How long and deletion</h2>
<p>Records are kept while the team uses the bot. To see or delete your data, ask your server's administrators, who can ask the bot's operator to remove it.</p>

<h2>Changes</h2>
<p>If this policy changes, this page will be updated and the date above will change.</p>
`);

export const termsHtml = page('Terms of Service', `
<p>The task master is a Discord bot that teams use to track shifts, tasks and GitHub activity. By adding it to a server or using its commands, you agree to these terms.</p>

<h2>Use</h2>
<ul>
  <li>Use the bot only for your team's work, in the servers where it was added.</li>
  <li>Don't try to break, overload or misuse the bot, or read data you aren't meant to see.</li>
  <li>Team leads are responsible for the tasks they assign and the reviews they give.</li>
</ul>

<h2>No warranty</h2>
<p>The bot is provided "as is" and may change or stop at any time. Hours and task records are for the team's own tracking. Check them before using them for anything official, such as payroll.</p>

<h2>Data</h2>
<p>The <a href="/privacy">Privacy Policy</a> explains how data is handled.</p>

<h2>Contact</h2>
<p>For questions, contact the administrators of the Discord server where you use the bot.</p>
`);
