// The save bar that sticks to the bottom while there are unsaved edits, and the notes above the
// editor: saved, restart needed, problems in the file, a conflict, or an error.
import type { ConfigProblem } from '../../types';
import { cx } from '../../lib/format';
import type { ReviewLine } from '../../lib/configReview';
import { Button } from '../Button';
import { Callout } from '../Callout';
import { ErrorLine } from '../ErrorLine';
import { RestartNow } from './RestartNow';

export function SaveBar({
  label,
  saving,
  failed = false,
  review,
  onSave,
  onDiscard,
  onShowProblems,
}: {
  label: string;
  saving: boolean;
  /** The last save was refused and the edits are still pending: the bar says so and turns red. */
  failed?: boolean;
  /** The pending edits for the Review list; absent in the YAML tab. */
  review?: ReviewLine[];
  onSave: () => void;
  onDiscard: () => void;
  /** Scrolls to the notes that explain a refused save. */
  onShowProblems?: () => void;
}) {
  return (
    <div className={cx('config-savebar fx-enter', failed ? 'tone-danger fx-attention' : 'tone-warn')} role="region" aria-label="Unsaved changes">
      <div className="config-savebar-status">
        <span className={cx('st', failed ? 'tone-danger' : 'tone-warn')}>
          <span className="st-mark" aria-hidden="true" />
          {saving ? 'Saving…' : failed ? `Not saved. ${label}` : label}
        </span>
        {failed && onShowProblems ? (
          <button type="button" className="link-button small" onClick={onShowProblems}>Show why</button>
        ) : null}
        {review && review.length > 0 ? (
          <details className="config-review">
            <summary>Review</summary>
            <ul className="config-review-list">
              {review.map((line, index) => (
                <li key={index}>
                  <span className="mono">{line.path}</span>
                  <span><del>{line.from}</del> <span aria-hidden="true">→</span><span className="sr-only"> changes to </span> <ins>{line.to}</ins></span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      <div className="config-savebar-actions">
        <Button variant="ghost" disabled={saving} onClick={onDiscard}>Discard</Button>
        <Button variant="primary" disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  );
}

/** Shown for a few seconds after a save, in the bar's place: what happened, and whether a restart is still needed. */
export function SavedBar({ restart }: { restart: boolean }) {
  return (
    <div className="config-savebar config-savebar--saved tone-ok" role="status">
      <span className="st tone-ok"><span className="st-mark" aria-hidden="true" />Saved and reloaded.</span>
      {restart ? <span className="muted small">Some settings need a restart: see the note above.</span> : null}
    </div>
  );
}

export interface ConfigNoticeState {
  saved: boolean;
  restart: string[];
  problems: ConfigProblem[];
  conflict: boolean;
  /** The server's message when a save wrote the file but could not reload it, else null. */
  reloadFailed: string | null;
  error: unknown;
}

/**
 * Notes above the editor. The problems list says which lines were refused; the field-level
 * messages are shown under each field by the editor itself.
 */
export function ConfigNotes({
  state,
  onDismissRestart,
  onLoadLatest,
  restartAddr,
  onShowProblem,
  restored,
  onDismissRestored,
}: {
  state: ConfigNoticeState;
  /** The saved server.addr, where the UI will be after a restart. */
  restartAddr?: string;
  onDismissRestart: () => void;
  onLoadLatest: () => void;
  /** Jumps to the field a problem names; offered only for problems that name one. */
  onShowProblem?: (path: string) => void;
  /** How many unsaved edits were brought back from before the owner left the page. */
  restored?: number;
  onDismissRestored?: () => void;
}) {
  const { restart, problems, conflict, reloadFailed, error } = state;
  return (
    <div className="config-notes" id="config-notes" tabIndex={-1}>
      {restored !== undefined && restored > 0 ? (
        <Callout tone="info">
          Restored {restored} unsaved change{restored === 1 ? '' : 's'} from before you left this page. Review{' '}
          {restored === 1 ? 'it' : 'them'} before saving.{' '}
          <button type="button" className="link-button" onClick={onDismissRestored}>
            Dismiss
          </button>
        </Callout>
      ) : null}
      {reloadFailed !== null ? (
        <Callout tone="danger">
          Saved to the file, but onett could not reload it: {reloadFailed}. Fix the problem and press Reload
          from file.
        </Callout>
      ) : null}
      {restart.length > 0 ? (
        <Callout tone="info">
          These settings take effect after onett restarts: {restart.join(', ')}.{' '}
          <RestartNow settings={restart} addr={restartAddr} />{' '}
          <button type="button" className="link-button" onClick={onDismissRestart}>
            Dismiss
          </button>
        </Callout>
      ) : null}
      {conflict ? (
        <Callout tone="danger" title="Not saved">
          The file changed on disk since you opened it.{' '}
          <button type="button" className="link-button" onClick={onLoadLatest}>
            Load the latest (discards your edits)
          </button>
        </Callout>
      ) : null}
      {problems.length > 0 ? (
        <Callout tone="danger" title="Not saved">
          <ul className="config-problems">
            {problems.map((problem, index) => (
              <li key={index}>
                <span className="mono">{problem.path || 'file'}</span>: {problem.message}
                {onShowProblem && problem.path ? (
                  <>
                    {' '}
                    <button type="button" className="link-button small" onClick={() => onShowProblem(problem.path)}>
                      Show
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Callout>
      ) : null}
      <ErrorLine error={error} />
    </div>
  );
}
