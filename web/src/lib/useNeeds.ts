// What needs the owner right now, from one place: the Inbox lists it and the shell takes the
// line's mood from it, so the headline's mark and the brand's colour cannot disagree.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listProblems } from '../api';
import { keys } from '../keys';
import { LIST_REFRESH_MS, useApprovals } from '../queries';
import { buildNeeds, type Need } from './needs';

export type Mood = 'go' | 'warn' | 'bad';

/** Red while any need is a problem, amber while only approvals wait, else blue. */
export function moodOf(needs: Need[]): Mood {
  if (needs.some((need) => need.kind === 'problem')) return 'bad';
  return needs.length > 0 ? 'warn' : 'go';
}

export function useNeeds() {
  const problems = useQuery({ queryKey: keys.problemsAll, queryFn: listProblems, refetchInterval: LIST_REFRESH_MS });
  const approvals = useApprovals('pending');
  const needs = useMemo(() => buildNeeds(problems.data ?? [], approvals.data ?? []), [problems.data, approvals.data]);
  return { problems, approvals, needs };
}
