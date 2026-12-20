import type { ReactNode } from 'react';
import { isUnreachable } from '../lib/verdict';
import { Button } from './Button';
import { Callout } from './Callout';
import { ErrorLine } from './ErrorLine';
import '../pages/work.css';

/**
 * A failed request with its way out. When onett cannot be reached, `stale` says what is still on
 * screen (if there is data) and `missing` says what is not; otherwise the server's own words show.
 */
export function LoadProblem({
  error,
  hasData,
  stale,
  missing,
  onRetry,
}: {
  error: unknown;
  hasData: boolean;
  stale: ReactNode;
  missing: ReactNode;
  onRetry: () => void;
}) {
  if (!error) return null;
  if (isUnreachable(error)) {
    return (
      <div className="load-problem">
        <Callout tone="muted">{hasData ? stale : missing}</Callout>
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div className="load-problem">
      <ErrorLine error={error} />
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
