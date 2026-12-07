import { describe, expect, it } from 'vitest';
import type { Run } from '../types';
import { runDisplayStatus, runEnding } from './runEnding';

const NOW = Date.parse('2026-11-05T12:00:00Z');
const run = (over: Partial<Run>): Run => ({
  id: 'r1', task_id: 't1', project: 'p', role: 'senior-engineer', harness: 'claude', status: 'failed',
  started_at: '2026-11-05T10:00:00Z', last_output_at: '2026-11-05T10:00:00Z', exit_code: 1, cost_usd: 0,
  input_tokens: 0, output_tokens: 0, ...over,
});
const end = (over: Partial<Run>, holdUntil?: string) => runEnding(run(over), { holdUntil, now: NOW });

describe('runEnding', () => {
  it('has no ending while the run is active', () => {
    expect(end({ status: 'running' })).toBeUndefined();
    expect(end({ status: 'starting' })).toBeUndefined();
  });
  it('shows the summary of a succeeded run, and nothing without one', () => {
    expect(end({ status: 'succeeded', summary: 'Added X.' })).toEqual({ cause: 'succeeded', word: 'Succeeded', sentence: 'Added X.', tone: 'done' });
    expect(end({ status: 'succeeded' })).toBeUndefined();
    expect(end({ status: 'succeeded', summary: '  ' })).toBeUndefined();
  });
  it('words each stop in plain sentences', () => {
    expect(end({ status: 'failed' })).toMatchObject({ cause: 'failed', word: 'Failed', tone: 'stop', sentence: 'The senior engineer stopped with an error.' });
    expect(end({ status: 'stalled' })).toMatchObject({ word: 'Stalled', tone: 'stop', sentence: 'The senior engineer stopped answering, so onett ended the run.' });
    expect(end({ status: 'timed_out' })).toMatchObject({ word: 'Timed out', sentence: 'The run ran past its time limit, so onett ended it.' });
    expect(end({ status: 'denied' })).toMatchObject({ word: 'Denied', sentence: 'A tool call was denied, so the run stopped.' });
  });
  it('calls an interrupted run yellow and says the task resumes', () => {
    expect(end({ status: 'interrupted', error: 'onett restarted' })).toEqual({
      cause: 'interrupted', word: 'Interrupted', tone: 'call',
      sentence: 'onett restarted during this run. The task picks up again without using an attempt.',
    });
  });
  it('keeps a plain cancelled run grey', () => {
    expect(end({ status: 'cancelled' })).toEqual({ cause: 'cancelled', word: 'Cancelled', sentence: 'This run was cancelled.', tone: 'off' });
    expect(end({ status: 'cancelled', error: 'cancelled by owner' })?.cause).toBe('cancelled');
  });
  it('turns a cancelled run with a "rate limited:" error into rate_limited, yellow', () => {
    const e = end({ status: 'cancelled', error: 'rate limited: try later' }, '2026-11-05T12:37:00Z');
    expect(e).toMatchObject({ cause: 'rate_limited', word: 'Rate limited', tone: 'call' });
    expect(e?.sentence).toMatch(/^claude hit its rate limit\. onett can start a new run at \d\d:\d\d \(in 37m\)\.$/);
  });
  it('falls back without a hold, or with one that has passed', () => {
    expect(end({ status: 'cancelled', error: 'rate limited: x' })?.sentence).toBe('claude hit its rate limit. Try again later.');
    expect(end({ status: 'cancelled', error: 'rate limited: x' }, '2026-11-05T11:00:00Z')?.sentence).toBe('claude hit its rate limit. onett can start a new run now.');
  });
  it('counts an unknown status as failed', () => {
    expect(end({ status: 'weird' as Run['status'] })?.cause).toBe('failed');
  });
});

describe('runDisplayStatus', () => {
  it('is rate_limited only for a cancelled run with a rate limit error', () => {
    expect(runDisplayStatus(run({ status: 'cancelled', error: 'rate limited: x' }))).toBe('rate_limited');
    expect(runDisplayStatus(run({ status: 'cancelled', error: 'stopped' }))).toBe('cancelled');
    expect(runDisplayStatus(run({ status: 'failed', error: 'rate limited: x' }))).toBe('failed');
  });
});
