import { describe, expect, it } from 'vitest';
import type { Approval, Problem, Task } from '../types';
import { shortTime } from './activity';
import { loopLabel } from './loopLabel';
import type { Need } from './needs';
import { needWords, releaseFailure } from './needWords';

const created = '2026-11-05T09:55:00Z';
const now = Date.parse('2026-11-05T10:00:00Z');

const task = (over: Partial<Task> = {}): Task => ({ id: 't1', title: 'Task', risk: 'low', pr_number: 12, ...over }) as Task;

const approvalNeed = (over: Partial<Approval> = {}): Need => {
  const approval = { id: 'a1', task_id: 't1', project: 'onett', kind: 'merge', title: 'Merge the change', reason: '', status: 'pending', created_at: created, ...over } as Approval;
  return { kind: 'approval', key: 'approval:a1', project: 'onett', lamp: 'call', since: created, approval };
};

const problemNeed = (over: Partial<Problem> = {}): Need => {
  const problem = { kind: 'blocked_tasks', project: 'onett', key: 'k', title: 'stuck work', detail: '', count: 1, since: created, ...over } as Problem;
  return { kind: 'problem', key: problem.key, project: problem.project, lamp: 'stop', since: problem.since, problem };
};

describe('needWords: approvals', () => {
  it('words a merge approval with its PR, risk and age', () => {
    expect(needWords(approvalNeed(), task(), now)).toEqual({
      kind: 'Approve this merge',
      title: 'Merge the change',
      meta: ['onett', 'PR #12', 'low risk'],
      age: 'asked 5m ago',
      tone: 'accent',
      rollback: false,
    });
  });

  it('drops the title\'s own "Merge: ", which the kind already says', () => {
    expect(needWords(approvalNeed({ title: 'Merge: Show elapsed time (#297)' }), task(), now).title).toBe('Show elapsed time (#297)');
  });

  it('words a command approval', () => {
    expect(needWords(approvalNeed({ kind: 'command' }), undefined, now).kind).toBe('Approve a command');
  });

  it('words any other approval with its kind in words', () => {
    expect(needWords(approvalNeed({ kind: 'deploy_prod' }), undefined, now).kind).toBe('Approve: deploy prod');
  });

  it('says unrated risk for a known task with no risk, and drops the PR when there is none', () => {
    const words = needWords(approvalNeed(), task({ risk: '', pr_number: undefined }), now);
    expect(words.meta).toEqual(['onett', 'unrated risk']);
  });

  it('leaves the risk out when the task is not known', () => {
    expect(needWords(approvalNeed(), undefined, now).meta).toEqual(['onett']);
  });
});

describe('needWords: problems', () => {
  it('words two or more blocked tasks as one danger item, with the title capitalised', () => {
    const need = problemNeed({ count: 2, since: '2026-11-05T09:30:00Z', told_at: '2026-11-05T09:50:00Z' });
    const words = needWords(need, undefined, now);
    expect(words).toEqual({
      kind: '2 tasks blocked',
      title: 'Stuck work',
      meta: ['onett'],
      age: `since ${shortTime(new Date('2026-11-05T09:30:00Z'), now)} · told you ${shortTime(new Date('2026-11-05T09:50:00Z'), now)}`,
      tone: 'danger',
      rollback: false,
    });
  });

  it('words one blocked task that is not a release failure as a plain block', () => {
    const need = problemNeed({ tasks: [{ id: 't1', title: 'Add the thing', attempts: 2, max_attempts: 3 }] });
    const words = needWords(need, task({ blocked_reason: 'the agent could not start' }), now);
    expect(words).toEqual({
      kind: 'A task is blocked',
      title: 'Add the thing',
      meta: ['onett', 'attempt 2 of 3'],
      age: '5m ago',
      tone: 'danger',
      rollback: false,
    });
  });

  it('words a rolled back release, with its rollback flag set', () => {
    const need = problemNeed({ tasks: [{ id: 't1', title: 'Ship it', attempts: 1, max_attempts: 3 }] });
    const words = needWords(need, task({ blocked_reason: 'release failed: health check failed; rolled back to a1b2c3d; incident task 01JD8Z' }), now);
    expect(words).toMatchObject({ kind: 'A release was rolled back', title: 'Ship it', rollback: true, tone: 'danger' });
  });

  it('words a release that failed without a rollback', () => {
    const need = problemNeed();
    const words = needWords(need, task({ blocked_reason: 'release failed: build broke' }), now);
    expect(words).toMatchObject({ kind: 'A release failed', title: 'Stuck work', rollback: true });
    expect(words.meta).toEqual(['onett']);
    expect(words.age).toBe('5m ago');
  });

  it('words failing loops by name, with the count', () => {
    const need = problemNeed({
      kind: 'failing_loops',
      count: 2,
      loops: [
        { name: 'issue_intake', fails: 3, since: created },
        { name: 'pr_shepherd', fails: 1, since: created },
      ],
    });
    const words = needWords(need, undefined, now);
    expect(words.kind).toBe('2 loops are failing');
    expect(words.title).toBe(`${loopLabel('issue_intake')}, ${loopLabel('pr_shepherd')}`);
    expect(words.age.endsWith('not told yet')).toBe(true);
  });

  it('words one failing loop in the singular, and says so when no loops are listed', () => {
    const words = needWords(problemNeed({ kind: 'failing_loops', count: 1, loops: [{ name: 'issue_intake', fails: 1, since: created }] }), undefined, now);
    expect(words.kind).toBe('1 loop is failing');
    const none = needWords(problemNeed({ kind: 'failing_loops', count: 4, title: '' }), undefined, now);
    expect(none).toMatchObject({ kind: '4 loops are failing', title: 'Loops are failing' });
  });

  it('words a blocked goal with its title as is', () => {
    const words = needWords(problemNeed({ kind: 'blocked_goal', title: 'ship the redesign' }), undefined, now);
    expect(words).toEqual({ kind: 'A goal is blocked', title: 'ship the redesign', meta: ['onett'], age: '5m ago', tone: 'danger', rollback: false });
  });
});

describe('releaseFailure', () => {
  it('reads the rolled back version and the incident from the example reason', () => {
    expect(releaseFailure('release failed: health check failed: 502 from /healthz; rolled back to a1b2c3d; incident task 01JD8Z')).toEqual({
      text: 'health check failed: 502 from /healthz; rolled back to a1b2c3d',
      rolledBackTo: 'a1b2c3d',
      incidentId: '01JD8Z',
    });
  });

  it('is case-insensitive and leaves out the parts it does not find', () => {
    expect(releaseFailure('  RELEASE FAILED: build broke ')).toEqual({ text: 'build broke' });
  });

  it('is null for any other reason', () => {
    expect(releaseFailure('merge failed: conflicts')).toBeNull();
    expect(releaseFailure(undefined)).toBeNull();
  });
});
