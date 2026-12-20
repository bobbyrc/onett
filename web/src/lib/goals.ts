// Which controls a goal offers. They mirror the server's rules (docs/api.md): pause needs an
// active goal, resume a paused or blocked one, block an active or paused one, done any not done.
import type { GoalStatus, Task } from '../types';

export type GoalAction = 'pause' | 'resume' | 'done' | 'block';

export function goalActions(status: GoalStatus): GoalAction[] {
  switch (status) {
    case 'active':
      return ['pause', 'block', 'done'];
    case 'paused':
      return ['resume', 'block', 'done'];
    case 'blocked':
      return ['resume', 'done'];
    default:
      return [];
  }
}

/** Done and block need a written reason; the server rejects an empty one. */
export function needsText(action: GoalAction): boolean {
  return action === 'done' || action === 'block';
}

/** A goal's tasks by what they are doing. Cancelled tasks are left out of the total. */
export interface GoalProgress {
  total: number;
  done: number;
  moving: number;
  waiting: number;
  stopped: number;
  queued: number;
}

export function goalProgress(tasks: Pick<Task, 'status'>[]): GoalProgress {
  const p = { done: 0, moving: 0, waiting: 0, stopped: 0, queued: 0 };
  for (const t of tasks) {
    switch (t.status) {
      case 'done':
        p.done++;
        break;
      case 'running':
      case 'review':
      case 'merged':
      case 'deploying':
        p.moving++;
        break;
      case 'awaiting_approval':
        p.waiting++;
        break;
      case 'blocked':
      case 'failed':
        p.stopped++;
        break;
      case 'queued':
        p.queued++;
        break;
    }
  }
  return { ...p, total: p.done + p.moving + p.waiting + p.stopped + p.queued };
}

/** "3 of 7 tasks done · 1 stopped · 1 waiting for you · 2 moving", or "No tasks yet.". */
export function progressSentence(p: GoalProgress): string {
  if (p.total === 0) return 'No tasks yet.';
  const parts = [`${p.done} of ${p.total} ${p.total === 1 ? 'task' : 'tasks'} done`];
  if (p.stopped > 0) parts.push(`${p.stopped} stopped`);
  if (p.waiting > 0) parts.push(`${p.waiting} waiting for you`);
  if (p.moving > 0) parts.push(`${p.moving} moving`);
  if (p.queued > 0) parts.push(`${p.queued} queued`);
  return parts.join(' · ');
}
