// Why a turn stopped, in words the owner can act on. Pure logic: the transcript decides which
// runs earn a note, and TurnNote draws it.
import type { RunStatus } from '../types';

export type StopCause = 'rate_limited' | 'failed' | 'stalled' | 'timed_out' | 'denied';

/** The word beside the note's lamp. */
export const STOP_WORD: Record<StopCause, string> = {
  rate_limited: 'Rate limited',
  failed: 'Failed',
  stalled: 'Stalled',
  timed_out: 'Timed out',
  denied: 'Denied',
};

/** True for a run cancelled because the harness hit its rate limit. */
export function isRateLimited(error?: string): boolean {
  return !!error && error.startsWith('rate limited:');
}

/**
 * The cause of a run that did not succeed, or undefined when it needs no note: still live,
 * succeeded, or cancelled by a person (the activity line already says "Stopped after 40s").
 * A run whose status is unknown counts as failed.
 */
export function stopCause(status: RunStatus | undefined, error?: string, holdUntil?: string): StopCause | undefined {
  if (isRateLimited(error) || holdUntil) return 'rate_limited';
  switch (status) {
    case undefined:
    case 'failed':
      return 'failed';
    case 'stalled':
    case 'timed_out':
    case 'denied':
      return status;
    default:
      return undefined;
  }
}

/** "37m", "1h 5m": the coarse wait until `ms` from now has passed. */
function inWords(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** HH:MM on a 24-hour clock. */
export function clockTime(d: Date): string {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * The note's one sentence. `agent` is "orchestrator" or the task agent's role in lower case;
 * `harness` is the CLI that hit the limit. `now` (ms) only matters for a rate limit. `unit` is
 * what ended: a chat "turn" (the default) or a whole "run".
 */
export function stopSentence(
  cause: StopCause,
  o: { agent: string; harness?: string; holdUntil?: string; now: number; unit?: 'turn' | 'run' },
): string {
  const unit = o.unit ?? 'turn';
  switch (cause) {
    case 'rate_limited': {
      const who = o.harness || 'The harness';
      const until = o.holdUntil ? new Date(o.holdUntil) : undefined;
      if (!until || Number.isNaN(until.getTime())) return `${who} hit its rate limit. Try again later.`;
      const left = until.getTime() - o.now;
      if (left <= 0) return `${who} hit its rate limit. onett can start a new ${unit} now.`;
      return `${who} hit its rate limit. onett can start a new ${unit} at ${clockTime(until)} (in ${inWords(left)}).`;
    }
    case 'failed':
      return `The ${o.agent} stopped with an error.`;
    case 'stalled':
      return `The ${o.agent} stopped answering, so onett ended the ${unit}.`;
    case 'timed_out':
      return `The ${unit} ran past its time limit, so onett ended it.`;
    case 'denied':
      return `A tool call was denied, so the ${unit} stopped.`;
  }
}
