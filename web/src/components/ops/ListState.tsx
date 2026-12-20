// Decides what a list shows: a skeleton while the first data loads, a load problem when a fetch
// fails (with the last data kept under it), or the list itself.
import type { ReactNode } from 'react';
import { ApiError } from '../../api';
import { isUnreachable } from '../../lib/verdict';
import { RelTime } from '../RelTime';
import { LoadProblem } from './LoadProblem';
import { Skeleton } from './Skeleton';

export interface QueryLike<T> {
  data?: T;
  error?: unknown;
  isError?: boolean;
  fetchStatus?: string;
  dataUpdatedAt?: number;
  refetch?: () => unknown;
}

export function ListState<T>({
  query,
  what,
  rows,
  lead = 0,
  children,
}: {
  query: QueryLike<T>;
  what: string;
  rows?: number;
  lead?: number;
  children: (data: T) => ReactNode;
}) {
  // A paused query has no connection to try, so it reads as unreachable.
  const paused = query.fetchStatus === 'paused';
  const failed = Boolean(query.isError) || paused;
  const unreachable = paused || (isUnreachable(query.error) && !(query.error instanceof ApiError));
  const retry = () => void query.refetch?.();

  if (query.data === undefined) {
    return failed ? (
      <LoadProblem what={what} error={query.error} unreachable={unreachable} onRetry={retry} />
    ) : (
      <Skeleton what={what} rows={rows} lead={lead} />
    );
  }

  const age = query.dataUpdatedAt ? <RelTime value={new Date(query.dataUpdatedAt).toISOString()} /> : null;
  return (
    <>
      {failed ? (
        <LoadProblem
          what={what}
          error={query.error}
          unreachable={unreachable}
          stale={age ? <>Showing what loaded {age}.</> : 'Showing the last loaded results.'}
          onRetry={retry}
        />
      ) : null}
      {children(query.data)}
    </>
  );
}
