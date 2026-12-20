import type { ReactNode } from 'react';
import type { RunEnding as Ending } from '../lib/runEnding';
import { Clamped } from './BlockedReason';
import { StateMark } from './StateMark';
import './RunEnding.css';

/** The shape that marks each ending's tone. */
const MARK = { done: 'ok', stop: 'danger', call: 'warn', off: 'muted' } as const;

/** Causes whose raw error is worth showing; an interrupted or succeeded run has none to show. */
const SHOWS_ERROR = new Set(['failed', 'stalled', 'timed_out', 'denied', 'rate_limited', 'cancelled']);

/**
 * Why a run ended: a 10px state mark with its word, one plain sentence, the raw error in mono under it
 * (clamped to three lines), and the caller's actions on the right (under the text on a phone).
 * The look follows the Chat page's TurnNote.
 */
export function RunEnding({ ending, error, actions }: { ending: Ending; error?: string; actions?: ReactNode }) {
  const raw = SHOWS_ERROR.has(ending.cause) ? error : undefined;
  return (
    <div className={`run-ending run-ending--${ending.tone}`} role="note">
      <div className="run-ending-main">
        <p className="run-ending-line">
          <StateMark tone={MARK[ending.tone]} className="run-ending-mark" />
          <span className="run-ending-word">{ending.word}</span>
          {ending.cause === 'succeeded' ? null : <span className="run-ending-sentence">{ending.sentence}</span>}
        </p>
        {ending.cause === 'succeeded' ? (
          <Clamped text={ending.sentence} className="blocked-reason-text run-ending-summary" more="Show more" less="Show less" />
        ) : null}
        {raw ? <Clamped text={raw} className="blocked-reason-text run-ending-error mono" more="Show full error" less="Show less" /> : null}
      </div>
      {actions ? <div className="run-ending-actions">{actions}</div> : null}
    </div>
  );
}
