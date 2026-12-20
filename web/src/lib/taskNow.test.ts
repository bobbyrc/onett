import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { taskNow } from './taskNow';

type Input = Parameters<typeof taskNow>[0];
const base: Input = {
  status: 'queued',
  attempts: 1,
  max_attempts: 3,
  pr_number: undefined,
  waiting_on: undefined,
  blocked_cause: undefined,
  blocked_reason: undefined,
  queue_position: 0,
  project_queue_position: 0,
};
const off = { paused: false, canOperate: true, verifying: false };
const of = (over: Partial<Task>, o = off) => taskNow({ ...base, ...over } as Input, o);

describe('taskNow', () => {
  it('a queued task in a paused project waits for the resume', () => {
    expect(of({ status: 'queued' }, { ...off, paused: true })).toEqual({
      now: 'Queued, but this project is paused.',
      next: 'It starts when the project is resumed.',
    });
  });
  it('a queued task behind others names how many, singular and plural', () => {
    expect(of({ status: 'queued', waiting_on: ['a'] }).now).toBe('Queued behind 1 other task.');
    expect(of({ status: 'queued', waiting_on: ['a', 'b'] })).toEqual({
      now: 'Queued behind 2 other tasks.',
      next: 'It starts when they have merged.',
    });
  });
  it('a queued task says its place in line when it has one', () => {
    expect(of({ status: 'queued', queue_position: 1 }).now).toBe('Queued. #1 next in line.');
    expect(of({ status: 'queued', queue_position: 0 })).toEqual({ now: 'Queued.', next: 'An agent picks it up when one is free.' });
  });
  it('a running task says its attempt, and where its commits go', () => {
    expect(of({ status: 'running', attempts: 2, max_attempts: 3, pr_number: 9 })).toEqual({
      now: 'An agent is working on it (attempt 2 of 3).',
      next: 'onett pushes the new commits to the pull request.',
    });
    expect(of({ status: 'running', pr_number: undefined }).next).toBe('onett opens a pull request when the agent finishes.');
  });
  it('a task in review, awaiting approval, merged, done', () => {
    expect(of({ status: 'review' })).toEqual({
      now: 'The pull request is in CI and agent review.',
      next: 'If both pass, the risk policy merges it or asks you.',
    });
    expect(of({ status: 'awaiting_approval' })).toEqual({ now: 'Waiting for you.', next: 'Approve or reject the merge below.' });
    expect(of({ status: 'merged' })).toEqual({ now: 'Merged.', next: 'A project with a deployer releases it next.' });
    expect(of({ status: 'done' })).toEqual({ now: 'Done.', next: '' });
  });
  it('a deploying task is released and watched, or still deploying', () => {
    expect(of({ status: 'deploying' }, { ...off, verifying: true })).toEqual({
      now: 'Released. onett is watching its health.',
      next: 'If it stays healthy the task is done; if not, onett rolls it back.',
    });
    expect(of({ status: 'deploying' })).toEqual({ now: 'Deploying the merged change.', next: 'Then onett watches the release\'s health.' });
  });
  it('a blocked task says why, and offers the choices to an operator only', () => {
    const why = { blocked_cause: 'CI failed' };
    expect(of({ status: 'blocked', ...why })).toEqual({ now: 'Stopped: CI failed', next: 'Retry or cancel it below.' });
    expect(of({ status: 'blocked', ...why }, { ...off, canOperate: false })).toEqual({
      now: 'Stopped: CI failed',
      next: 'An operator can retry or cancel it.',
    });
  });
  it('a failed or cancelled task offers a retry only to an operator', () => {
    expect(of({ status: 'failed' })).toEqual({ now: 'Failed after its attempts.', next: 'Retry puts it back in the queue.' });
    expect(of({ status: 'failed' }, { ...off, canOperate: false })).toEqual({ now: 'Failed after its attempts.', next: '' });
    expect(of({ status: 'cancelled' })).toEqual({ now: 'Cancelled.', next: 'Retry puts it back in the queue.' });
    expect(of({ status: 'cancelled' }, { ...off, canOperate: false }).next).toBe('');
  });
});
