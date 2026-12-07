import { describe, expect, it } from 'vitest';
import { AWAITING_APPROVAL_WHY, NO_REASON, taskWhy } from './taskWhy';

describe('taskWhy', () => {
  it('prefers the cause over the reason', () => {
    expect(taskWhy({ status: 'blocked', blocked_cause: 'Workspace setup failed', blocked_reason: 'long text' })).toBe(
      'Workspace setup failed',
    );
  });

  it('uses the first non-empty line of the reason', () => {
    expect(taskWhy({ status: 'blocked', blocked_reason: '\n  \nRun was denied.\nMore detail' })).toBe('Run was denied.');
  });

  it('says so when nothing was recorded', () => {
    expect(taskWhy({ status: 'blocked' })).toBe(NO_REASON);
    expect(taskWhy({ status: 'blocked', blocked_cause: ' ', blocked_reason: '\n ' })).toBe(NO_REASON);
  });

  it('names the approval wait and is empty for other statuses', () => {
    expect(taskWhy({ status: 'awaiting_approval' })).toBe(AWAITING_APPROVAL_WHY);
    expect(taskWhy({ status: 'running' })).toBe('');
  });
});
