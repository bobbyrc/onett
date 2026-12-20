import type { Task } from '../types';
import { queueLabel } from './taskGroups';
import { taskWhy } from './taskWhy';

/** The two sentences under a task's journey: what is true now, and what happens next. */
export function taskNow(
  task: Pick<
    Task,
    | 'status'
    | 'attempts'
    | 'max_attempts'
    | 'pr_number'
    | 'waiting_on'
    | 'blocked_cause'
    | 'blocked_reason'
    | 'queue_position'
    | 'project_queue_position'
  >,
  o: { paused: boolean; canOperate: boolean; verifying: boolean },
): { now: string; next: string } {
  const retryOrCancel = o.canOperate ? 'Retry or cancel it below.' : 'An operator can retry or cancel it.';
  const retry = o.canOperate ? 'Retry puts it back in the queue.' : '';
  switch (task.status) {
    case 'queued': {
      if (o.paused) return { now: 'Queued, but this project is paused.', next: 'It starts when the project is resumed.' };
      const waiting = task.waiting_on?.length ?? 0;
      if (waiting > 0) {
        return {
          now: `Queued behind ${waiting} other ${waiting === 1 ? 'task' : 'tasks'}.`,
          next: 'It starts when they have merged.',
        };
      }
      const line = queueLabel(task);
      return { now: `Queued.${line ? ` ${line} in line.` : ''}`, next: 'An agent picks it up when one is free.' };
    }
    case 'running':
      return {
        now: `An agent is working on it (attempt ${task.attempts} of ${task.max_attempts}).`,
        next: task.pr_number
          ? 'onett pushes the new commits to the pull request.'
          : 'onett opens a pull request when the agent finishes.',
      };
    case 'review':
      return { now: 'The pull request is in CI and agent review.', next: 'If both pass, the risk policy merges it or asks you.' };
    case 'awaiting_approval':
      return { now: 'Waiting for you.', next: 'Approve or reject the merge below.' };
    case 'merged':
      return { now: 'Merged.', next: 'A project with a deployer releases it next.' };
    case 'deploying':
      if (o.verifying) {
        return {
          now: 'Released. onett is watching its health.',
          next: 'If it stays healthy the task is done; if not, onett rolls it back.',
        };
      }
      return { now: 'Deploying the merged change.', next: 'Then onett watches the release\'s health.' };
    case 'done':
      return { now: 'Done.', next: '' };
    case 'blocked':
      return { now: `Stopped: ${taskWhy(task)}`, next: retryOrCancel };
    case 'failed':
      return { now: 'Failed after its attempts.', next: retry };
    case 'cancelled':
      return { now: 'Cancelled.', next: retry };
    default:
      return { now: task.status, next: '' };
  }
}
