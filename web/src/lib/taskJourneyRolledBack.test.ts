import { describe, expect, it } from 'vitest';
import { journeyOf } from './taskJourney';

const REASON = 'release failed: health check failed; rolled back to a1b2c3d; incident task inc9';

describe('journey of a rolled-back task', () => {
  it('has passed Merge and stops at Deploy with "Rolled back", ending in Live', () => {
    const j = journeyOf({ status: 'blocked', pr_number: 61, merge_sha: 'c0ffee1', blocked_reason: REASON }, { state: 'rolled_back' });
    expect(j.stages.map((s) => s.state)).toEqual([...Array(6).fill('passed'), 'stopped', 'ahead', 'ahead']);
    expect(j.at).toBe(6);
    expect(j.note).toBe('Rolled back');
    expect(j.stages[8].label).toBe('Live');
  });

  it('is the same when the merge commit and the deployment did not load', () => {
    const j = journeyOf({ status: 'blocked', pr_number: 61, blocked_reason: REASON });
    expect(j.at).toBe(6);
    expect(j.stages[6].state).toBe('stopped');
    expect(j.note).toBe('Rolled back');
  });

  it('has no note for a release that failed without a rollback, or for another block', () => {
    expect(journeyOf({ status: 'blocked', pr_number: 61, blocked_reason: 'release failed: deploy command exited 1' }).note).toBeUndefined();
    const ci = journeyOf({ status: 'blocked', pr_number: 61, blocked_reason: 'CI failed' });
    expect(ci.at).toBe(3);
    expect(ci.note).toBeUndefined();
  });

  it('ends in Done for a task with no release', () => {
    expect(journeyOf({ status: 'done', pr_number: 61, merge_sha: 'c0ffee1' }, null).stages[8].label).toBe('Done');
  });
});
