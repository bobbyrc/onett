import { describe, expect, it } from 'vitest';
import { goalProgress, progressSentence } from './goals';
import type { Task, TaskStatus } from '../types';

const tasks = (...statuses: TaskStatus[]) => statuses.map((status) => ({ status }) as Pick<Task, 'status'>);

describe('goalProgress', () => {
  it('buckets each status and leaves cancelled tasks out of the total', () => {
    const p = goalProgress(
      tasks('done', 'running', 'review', 'merged', 'deploying', 'awaiting_approval', 'blocked', 'failed', 'queued', 'cancelled'),
    );
    expect(p).toEqual({ total: 9, done: 1, moving: 4, waiting: 1, stopped: 2, queued: 1 });
  });
  it('has no tasks when there are none', () => {
    expect(goalProgress([])).toEqual({ total: 0, done: 0, moving: 0, waiting: 0, stopped: 0, queued: 0 });
  });
});

describe('progressSentence', () => {
  it('says there are no tasks yet', () => {
    expect(progressSentence(goalProgress([]))).toBe('No tasks yet.');
  });
  it('uses the singular for one task and leaves out zero counts', () => {
    expect(progressSentence(goalProgress(tasks('done')))).toBe('1 of 1 task done');
  });
  it('lists stopped, waiting, moving and queued in that order', () => {
    expect(progressSentence(goalProgress(tasks('done', 'done', 'done', 'blocked', 'awaiting_approval', 'running', 'running', 'queued')))).toBe(
      '3 of 8 tasks done · 1 stopped · 1 waiting for you · 2 moving · 1 queued',
    );
  });
});
