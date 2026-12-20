import type { ReactNode } from 'react';
import { cx } from '../lib/format';
import { useNow } from '../lib/clock';
import { STOP_WORD, stopSentence } from '../lib/stopNote';
import type { Entry } from '../lib/transcript';
import { useArrivedLate } from '../lib/useEnter';

export type TurnNoteEntry = Extract<Entry, { kind: 'turn_error' }>;

/**
 * Why a turn stopped: a 10px lamp with its word, one plain sentence, the raw error behind a
 * Details disclosure, and the caller's action (Try again, or Open task) on the right.
 */
export function TurnNote({ entry, actions }: { entry: TurnNoteEntry; actions?: ReactNode }) {
  const now = useNow();
  const late = useArrivedLate();
  const sentence = stopSentence(entry.cause, {
    agent: entry.agent,
    harness: entry.harness,
    holdUntil: entry.holdUntil,
    now,
  });
  return (
    <div
      className={cx('tr-note tr-turn-error', entry.cause === 'rate_limited' ? 'tone-warn tr-turn-limited' : 'tone-danger', late && 'fx-attention')}
      role="note"
    >
      <div className="tr-turn-main">
        <p className="tr-turn-line">
          <span className={`tr-turn-lamp tr-turn-lamp-${entry.cause === 'rate_limited' ? 'limited' : 'danger'}`} aria-hidden="true" />
          <span className="tr-turn-word">{STOP_WORD[entry.cause]}</span>
          <span className="tr-turn-sentence">{sentence}</span>
        </p>
        <details className="tr-turn-details">
          <summary>Details</summary>
          <pre>{entry.text}</pre>
        </details>
      </div>
      {actions ? <div className="tr-turn-actions">{actions}</div> : null}
    </div>
  );
}
