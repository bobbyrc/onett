// The open decision beside the queue: the card of the selected need, a stamp over it for a moment
// after it was decided, or the calm card, the first-run steps or a skeleton when there is no card.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cx } from '../lib/format';
import type { Need } from '../lib/needs';
import type { Tone } from '../lib/status';
import { ApprovalCard } from './ApprovalCard';
import { ProblemCard } from './ProblemCard';

export function DecisionPane({
  need,
  position,
  decided,
  onDecided,
  now,
  loading,
  first,
  backTo,
}: {
  need: Need | undefined;
  position: { index: number; total: number } | null;
  decided: { word: string; tone: Tone } | null;
  onDecided: (word: string, tone: Tone) => void;
  now: number;
  loading: boolean;
  first: ReactNode | null;
  backTo: string;
}) {
  return (
    <section className="pane" aria-label="The selected decision" data-pane>
      {need && position ? (
        <p className="pane-nav">
          <Link className="btn btn-secondary pane-back" to={backTo}>
            ← Inbox
          </Link>
          <span className="pane-pos">
            Decision {position.index + 1} of {position.total}
          </span>
        </p>
      ) : null}
      <div className="pane-body fx-enter" key={need?.key ?? 'none'}>
        {need?.kind === 'approval' ? (
          <div inert={decided ? true : undefined}>
            <ApprovalCard approval={need.approval} hotkeys heading="h2" onDecided={onDecided} />
          </div>
        ) : need?.kind === 'problem' ? (
          <div inert={decided ? true : undefined}>
            <ProblemCard problem={need.problem} now={now} hotkeys heading="h2" onDecided={onDecided} />
          </div>
        ) : loading ? (
          <div className="pane-skeleton" aria-busy="true">
            <span className="sr-only">Loading what needs you</span>
          </div>
        ) : first ? (
          <div className="pane-first">{first}</div>
        ) : (
          <div className="calm">
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <circle cx="20" cy="20" r="17" />
              <path d="m12 20 6 6 11-13" />
            </svg>
            <h2>Nothing needs you.</h2>
            <p>
              Onett merges and ships work by itself. When a change needs your approval, a task is blocked or a release fails, it
              appears here with what you need to decide.
            </p>
          </div>
        )}
        {decided ? (
          <div className={cx('stamp', `tone-${decided.tone}`)} role="status">
            <b>{decided.word}</b>
          </div>
        ) : null}
      </div>
    </section>
  );
}
