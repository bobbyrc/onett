// The note shown when a list fails to load: says whether onett is reachable, and offers a retry.
import type { ReactNode } from 'react';
import { cx, errorMessage } from '../../lib/format';
import { Button } from '../Button';
import './ops.css';

export function LoadProblem({
  what,
  error,
  unreachable,
  stale,
  onRetry,
}: {
  what: string;
  error: unknown;
  unreachable: boolean;
  stale?: ReactNode;
  onRetry: () => void;
}) {
  return (
    <div className={cx('callout', stale !== undefined && 'callout-info', 'ops-problem')} role="status">
      <div className="ops-problem-words">
        <p>{unreachable ? 'Cannot reach onett.' : `Could not load ${what}.`}</p>
        {!unreachable && error ? <p className="muted small">{errorMessage(error)}</p> : null}
        {stale !== undefined ? <p className="muted small">{stale}</p> : null}
      </div>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}
