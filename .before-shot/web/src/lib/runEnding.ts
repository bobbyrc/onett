// Why a run ended, in words the owner can act on, derived from the run's status and error. The
// server keeps a rate-limited run as `cancelled` with a "rate limited:" error; this is the one
// place that turns it into a state of its own, shared by the Runs list and Run detail.
import type { Run } from '../types';
import { agentLabel } from './agentLabel';
import { isRateLimited, stopSentence, type StopCause } from './stopNote';

export type RunEndingCause =
  | 'succeeded'
  | 'failed'
  | 'stalled'
  | 'timed_out'
  | 'denied'
  | 'rate_limited'
  | 'interrupted'
  | 'cancelled';

export interface RunEnding {
  cause: RunEndingCause;
  /** The word beside the lamp. */
  word: string;
  sentence: string;
  tone: 'done' | 'stop' | 'call' | 'off';
}

const WORD: Record<RunEndingCause, string> = {
  succeeded: 'Succeeded',
  failed: 'Failed',
  stalled: 'Stalled',
  timed_out: 'Timed out',
  denied: 'Denied',
  rate_limited: 'Rate limited',
  interrupted: 'Interrupted',
  cancelled: 'Cancelled',
};

/** The status a pill shows: "rate_limited" for a cancelled run that hit its rate limit, else the run's status. */
export function runDisplayStatus(run: Run): string {
  return run.status === 'cancelled' && isRateLimited(run.error) ? 'rate_limited' : run.status;
}

/**
 * The ending of a finished run, or undefined while it is active, or when it succeeded with no
 * summary (nothing to say). `holdUntil` is when the run's harness may start work again, if onett
 * holds it. A status the UI does not know counts as failed.
 */
export function runEnding(run: Run, o: { holdUntil?: string; now: number }): RunEnding | undefined {
  const status = runDisplayStatus(run);
  const agent = agentLabel(run.role).toLowerCase();
  const make = (cause: RunEndingCause, sentence: string, tone: RunEnding['tone']): RunEnding => ({ cause, word: WORD[cause], sentence, tone });
  switch (status) {
    case 'starting':
    case 'running':
      return undefined;
    case 'succeeded': {
      const summary = run.summary?.trim();
      return summary ? make('succeeded', summary, 'done') : undefined;
    }
    case 'rate_limited':
      return make(
        'rate_limited',
        stopSentence('rate_limited', { agent, harness: run.harness, holdUntil: o.holdUntil, now: o.now, unit: 'run' }),
        'call',
      );
    case 'interrupted':
      return make('interrupted', 'onett restarted during this run. The task picks up again without using an attempt.', 'call');
    case 'cancelled':
      return make('cancelled', 'This run was cancelled.', 'off');
    case 'stalled':
    case 'timed_out':
    case 'denied':
      return make(status, stopSentence(status as StopCause, { agent, now: o.now, unit: 'run' }), 'stop');
    default:
      return make('failed', stopSentence('failed', { agent, now: o.now, unit: 'run' }), 'stop');
  }
}
