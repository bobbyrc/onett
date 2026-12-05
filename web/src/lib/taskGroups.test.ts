import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { groupOf, groupTasks, queueLabel } from './taskGroups';

const t = (id: string, status: Task['status'], extra: Partial<Task> = {}): Task =>
  ({ id, status, ...extra }) as Task;

describe('groupTasks', () => {
  it('puts each status in its group and keeps the server order inside a group', () => {
    const groups = groupTasks([
      t('run', 'running'),
      t('rev', 'review'),
      t('dep', 'deploying'),
      t('q1', 'queued'),
      t('q2', 'queued'),
      t('w', 'queued', { waiting_on: ['run'] }),
      t('b', 'blocked'),
      t('ap', 'awaiting_approval'),
      t('d', 'done'),
      t('f', 'failed'),
    ]);
    expect(groups.map((g) => [g.key, g.tasks.map((x) => x.id)])).toEqual([
      ['needs_you', ['b', 'ap']],
      ['running', ['run']],
      ['in_progress', ['rev', 'dep']],
      ['queued', ['q1', 'q2']],
      ['waiting', ['w']],
      ['finished', ['d', 'f']],
    ]);
  });

  it('lists blocked before awaiting approval in Needs you, keeping the server order within each', () => {
    const groups = groupTasks([t('a1', 'awaiting_approval'), t('b1', 'blocked'), t('a2', 'awaiting_approval'), t('b2', 'blocked')]);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('needs_you');
    expect(groups[0].tasks.map((x) => x.id)).toEqual(['b1', 'b2', 'a1', 'a2']);
  });

  it('leaves out empty groups', () => {
    expect(groupTasks([t('q', 'queued')]).map((g) => g.key)).toEqual(['queued']);
    expect(groupTasks([])).toEqual([]);
  });

  it('treats a non-queued task with waiting_on as not waiting', () => {
    expect(groupOf(t('x', 'review', { waiting_on: ['y'] }))).toBe('in_progress');
  });
});

describe('queueLabel', () => {
  it('marks the first as next and shows the project position when it differs', () => {
    expect(queueLabel({ queue_position: 1, project_queue_position: 1 })).toBe('#1 next');
    expect(queueLabel({ queue_position: 3, project_queue_position: 3 })).toBe('#3');
    expect(queueLabel({ queue_position: 3, project_queue_position: 1 })).toBe('#3 (#1 in project)');
    expect(queueLabel({})).toBe('');
  });
});
