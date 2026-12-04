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

const TITLE_MAX = 60;

/** A title cut to 60 characters with an ellipsis, so a long one stays on one line. */
export function clipTitle(title: string): string {
  const t = title.trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t;
}

export interface WaitsFor {
  /** The first task it waits for; `title` is empty when that task is not among the loaded rows. */
  id: string;
  title: string;
  /** How many more tasks it waits for after the first. */
  more: number;
}

/**
 * What a queued task waits for, named from the rows already loaded (`titles` maps task id to
 * title). Null when it waits for nothing, or is not queued.
 */
export function waitsFor(t: Pick<Task, 'status' | 'waiting_on'>, titles: ReadonlyMap<string, string>): WaitsFor | null {
  const ids = t.waiting_on ?? [];
  if (t.status !== 'queued' || ids.length === 0) return null;
  return { id: ids[0], title: titles.get(ids[0]) ?? '', more: ids.length - 1 };
}
