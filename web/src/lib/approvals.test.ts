import { describe, expect, it } from 'vitest';
import { approvalSubject } from './approvals';

describe('approvalSubject', () => {
  it('drops the leading "Merge: " from a merge approval', () => {
    expect(approvalSubject({ kind: 'merge', title: 'Merge: Show elapsed time (#297)' })).toBe('Show elapsed time (#297)');
  });
  it('leaves a merge title without the prefix alone', () => {
    expect(approvalSubject({ kind: 'merge', title: 'Show elapsed time' })).toBe('Show elapsed time');
  });
  it('leaves other kinds alone', () => {
    expect(approvalSubject({ kind: 'deploy', title: 'Merge: not a merge' })).toBe('Merge: not a merge');
  });
});
