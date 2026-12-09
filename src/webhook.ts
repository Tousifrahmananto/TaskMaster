import { Env, Guild, postMessage } from './discord';
import { formatEvent, pingLogin, taskRefs } from './github';
import { getTask, submitTask } from './commands';

/** A GitHub event for one server (its webhook URL is /github/<server id>). */
export async function handleGithub(env: Env, g: Guild, event: string | null, p: any) {
  const content = formatEvent(event, p);
  if (content && g.feed_channel_id) {
    const login = pingLogin(event, p);
    const row = login
      ? await env.DB.prepare('SELECT discord_id FROM github_users WHERE github_login = ? COLLATE NOCASE').bind(login).first<{ discord_id: string }>()
      : null;
    await postMessage(env, g.feed_channel_id, row
      ? { content: `<@${row.discord_id}> ${content}`, allowed_mentions: { users: [row.discord_id] } }
      : { content, allowed_mentions: { parse: [] } });
  }
  if (event === 'pull_request') await linkTasks(env, g, p);
}

/** PRs naming "task-12" get linked to this server's task 12; merging one sends the task for review. */
async function linkTasks(env: Env, g: Guild, p: any) {
  const pr = p.pull_request;
  if (!['opened', 'reopened', 'ready_for_review', 'edited', 'closed'].includes(p.action)) return;
  for (const id of taskRefs(`${pr.title} ${pr.head.ref}`)) {
    const task = await getTask(env, g.guild_id, id);
    if (!task || task.status === 'approved') continue;
    await env.DB.prepare('UPDATE tasks SET pr_url = ? WHERE id = ?').bind(pr.html_url, task.id).run();
    if (p.action === 'closed' && pr.merged && task.status !== 'submitted' && g.tasks_channel_id) {
      await submitTask(env, g, { ...task, pr_url: pr.html_url }, `PR #${pr.number} merged`, `<@${task.assignee_id}> (via PR merge)`);
    }
  }
}
