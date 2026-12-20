// The one sentence at the top of the Triggers page: is anything failing, and what fires next.
// Pure function; the page decides where it shows.
import type { Trigger } from '../types';
import type { Tone } from './status';
import { triggerCounts } from './triggers';
import { formatRelative, parseTime } from './time';

export interface TriggerVerdict {
  tone: Tone;
  main: string;
  rest?: string;
}

/** The Triggers page's one sentence; null with no triggers. */
export function triggerVerdict(list: readonly Trigger[], now: number): TriggerVerdict | null {
  if (list.length === 0) return null;
  const c = triggerCounts([...list]);
  const counts = `${c.on} on · ${c.off} off`;

  if (c.failing > 0) {
    const main =
      c.failing === 1 ? '1 trigger’s last firing failed' : `${c.failing} triggers’ last firing failed`;
    return { tone: 'danger', main, rest: counts };
  }

  // The earliest enabled schedule still to come; a trigger with no readable time is not counted.
  let next: { name: string; at: Date } | null = null;
  for (const t of list) {
    const at = t.enabled && t.kind === 'schedule' ? parseTime(t.next_run_at) : null;
    if (!at || at.getTime() <= now) continue;
    if (next === null || at.getTime() < next.at.getTime()) next = { name: t.name, at };
  }
  if (next) {
    return { tone: 'info', main: `Next: ${next.name} ${formatRelative(next.at, now)}`, rest: counts };
  }

  if (c.on > 0) {
    const main = c.on === 1 ? '1 trigger is on' : `${c.on} triggers are on`;
    // Only issue triggers wait for an issue; a schedule with no time reported is just "on".
    const issuesOnly = list.every((t) => !t.enabled || t.kind === 'github_issue');
    return { tone: 'ok', main, rest: issuesOnly ? `waiting for the next issue · ${c.off} off` : `${c.off} off` };
  }
  return { tone: 'muted', main: 'Every trigger is off' };
}
