import type { Approval } from '../types';

/**
 * The title of a merge approval is "Merge: <task title> (#<PR>)". Where a line already says "Merge
 * approval", the prefix would say merge twice, so it is dropped; other kinds are left as they are.
 */
export function approvalSubject(approval: Pick<Approval, 'kind' | 'title'>): string {
  if (approval.kind !== 'merge') return approval.title;
  return approval.title.replace(/^Merge:\s+/, '');
}
