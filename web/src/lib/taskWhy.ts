import type { Task } from '../types';

export const NO_REASON = 'No reason was recorded.';
export const AWAITING_APPROVAL_WHY = 'Waiting for your merge approval.';

/**
 * The one line that says why a task waits on its owner: a blocked task's cause (or the first
 * non-empty line of its reason), or the approval wait. Empty for any other status.
 */
export function taskWhy(t: Pick<Task, 'status' | 'blocked_cause' | 'blocked_reason'>): string {
  if (t.status === 'awaiting_approval') return AWAITING_APPROVAL_WHY;
  if (t.status !== 'blocked') return '';
  const cause = t.blocked_cause?.trim();
  if (cause) return cause;
  const first = (t.blocked_reason ?? '').split('\n').map((l) => l.trim()).find((l) => l !== '');
  return first ?? NO_REASON;
}
