import type { Tone } from './status';
import type { Approval, Deployment, Run, Task } from '../types';
import { agentLabel } from './agentLabel';
import { runDisplayStatus } from './runEnding';
import { formatDuration, parseTime } from './time';
import { taskWhy } from './taskWhy';

export interface StoryEntry {
  key: string; // unique in one story
  at: string; // the ISO time as the API sent it
  tone: Tone;
  text: string;
  detail?: string; // one line: the first line of an error, a summary or a note
  href?: string; // an in-app path
  link?: string; // the link's words
}

const DETAIL_MAX = 200;

/** The first non-empty line, cut to 200 characters with an ellipsis; undefined when there is none. */
function firstLine(text: string | undefined): string | undefined {
  const line = (text ?? '').split('\n').map((l) => l.trim()).find((l) => l !== '');
  if (!line) return undefined;
  return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
}

const VERB: Record<string, [string, Tone]> = {
  succeeded: ['succeeded', 'ok'],
  failed: ['failed', 'danger'],
  stalled: ['stalled', 'danger'],
  timed_out: ['timed out', 'danger'],
  denied: ['was denied', 'danger'],
  cancelled: ['was cancelled', 'muted'],
  interrupted: ['was interrupted', 'warn'],
  rate_limited: ['hit a rate limit', 'warn'],
};

/** A task's story, oldest first, built from what the API records: its runs, approvals and deploys. */
export function taskStory(input: { task: Task; runs: Run[]; approvals: Approval[]; deployments: Deployment[]; sourceText: string }): StoryEntry[] {
  const { task, runs, approvals, deployments, sourceText } = input;
  const entries: StoryEntry[] = [{ key: 'created', at: task.created_at, tone: 'muted', text: `Queued from ${sourceText}` }];

  const ordered = [...runs].sort((a, b) => (parseTime(a.started_at)?.getTime() ?? 0) - (parseTime(b.started_at)?.getTime() ?? 0));
  ordered.forEach((run, i) => {
    const n = i + 1;
    const label = agentLabel(run.role) || 'Agent';
    const status = runDisplayStatus(run);
    const href = `/runs/${run.id}`;
    const link = 'Open run';
    if (status === 'starting' || status === 'running') {
      entries.push({ key: `run-${run.id}`, at: run.started_at, tone: 'info', text: `${label} started run ${n}`, href, link });
      return;
    }
    const [verb, tone] = VERB[status] ?? ['ended', 'muted'];
    const start = parseTime(run.started_at);
    const end = parseTime(run.ended_at);
    const took = start && end ? ` · ${formatDuration(end.getTime() - start.getTime())}` : '';
    entries.push({
      key: `run-${run.id}`,
      at: run.ended_at ?? run.started_at,
      tone,
      text: `Run ${n} ${verb} · ${label}${took}`,
      detail: firstLine(status === 'succeeded' ? run.summary : run.error),
      href,
      link,
    });
  });

  if (task.pushed_at) {
    entries.push({
      key: 'pushed',
      at: task.pushed_at,
      tone: 'ok',
      text: `onett pushed the branch${task.pr_number ? ` · PR #${task.pr_number}` : ''}`,
    });
  }

  for (const a of approvals) {
    entries.push({ key: `${a.id}-asked`, at: a.created_at, tone: 'accent', text: `onett asked for your approval: ${a.title}` });
    if (a.decided_at && a.status !== 'pending') {
      const approved = a.status === 'approved';
      entries.push({
        key: `${a.id}-decided`,
        at: a.decided_at,
        tone: approved ? 'ok' : 'danger',
        text: approved ? 'Approved' : 'Rejected',
        detail: a.note || undefined,
      });
    }
  }

  for (const d of deployments) {
    entries.push({ key: `${d.id}-start`, at: d.started_at, tone: 'muted', text: 'Deploy started' });
    const incident = d.incident_task_id
      ? { href: `/tasks/${d.incident_task_id}`, link: 'Open incident task' }
      : {};
    switch (d.state) {
      case 'healthy':
        entries.push({ key: `${d.id}-end`, at: d.updated_at, tone: 'ok', text: 'The release is healthy' });
        break;
      case 'verifying':
        entries.push({
          key: `${d.id}-verifying`,
          at: d.verifying_since ?? d.updated_at,
          tone: 'info',
          text: 'Released. onett is watching its health',
        });
        break;
      case 'rolled_back':
        entries.push({
          key: `${d.id}-end`,
          at: d.updated_at,
          tone: 'danger',
          text: 'The health check failed and the release was rolled back',
          detail: firstLine(d.notes),
          ...incident,
        });
        break;
      case 'failed':
        entries.push({ key: `${d.id}-end`, at: d.updated_at, tone: 'danger', text: 'The deploy failed', detail: firstLine(d.notes), ...incident });
        break;
      default:
        break;
    }
  }

  switch (task.status) {
    case 'blocked':
      entries.push({ key: 'now', at: task.blocked_at ?? task.updated_at, tone: 'danger', text: `Blocked: ${taskWhy(task)}` });
      break;
    case 'done':
      entries.push({ key: 'now', at: task.updated_at, tone: 'ok', text: 'Done' });
      break;
    case 'cancelled':
      entries.push({ key: 'now', at: task.updated_at, tone: 'muted', text: 'Cancelled' });
      break;
    case 'failed':
      entries.push({ key: 'now', at: task.updated_at, tone: 'danger', text: 'Failed' });
      break;
    case 'queued':
      // Back in the queue after earlier runs (a retry): say so, or the story ends on the old run.
      if (runs.length > 0) entries.push({ key: 'now', at: task.updated_at, tone: 'muted', text: 'Queued again' });
      break;
    default:
      break;
  }

  // Entries whose time does not parse are dropped. The entry for the state the task is in now always
  // comes last, whatever its time: recorded times can disagree (a blocked_at before created_at). The
  // rest sort by time; the sort is stable, so ties keep the order above.
  const now = entries.find((e) => e.key === 'now');
  const earlier = entries
    .filter((e) => e.key !== 'now' && parseTime(e.at) !== null)
    .sort((a, b) => (parseTime(a.at)?.getTime() ?? 0) - (parseTime(b.at)?.getTime() ?? 0));
  return now ? [...earlier, now] : earlier;
}
