import { describe, expect, it } from 'vitest';
import type { Approval, Problem } from '../types';
import { buildNeeds, type Need } from './needs';
import { ApiError } from '../api';
import { isUnreachable, verdictFor, type VerdictInput } from './verdict';

const NOW = Date.parse('2026-11-12T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const HOUR = 60 * 60_000;

const problem = (over: Partial<Problem>): Problem => ({
  kind: 'blocked_tasks',
  project: 'app',
  key: 'k',
  title: 'Something failed',
  detail: '',
  count: 1,
  since: ago(2 * HOUR),
  ...over,
});

const approval = (over: Partial<Approval>): Approval => ({
  id: 'a1',
  task_id: 't1',
  project: 'app',
  kind: 'merge',
  title: 'Add login',
  reason: '',
  status: 'pending',
  created_at: ago(2 * HOUR),
  ...over,
});

const input = (over: Partial<VerdictInput> & { needs?: Need[] } = {}): VerdictInput => ({
  projects: 2,
  owner: true,
  needs: [],
  activeRuns: 0,
  runsLoaded: true,
  paused: false,
  now: NOW,
  failed: false,
  unreachable: false,
  ...over,
});

const many = (n: number) =>
  buildNeeds(
    Array.from({ length: n }, (_, i) => problem({ key: `k${i}`, since: ago((i + 1) * HOUR) })),
    [],
  );
const one = (p: Partial<Problem>) => buildNeeds([problem(p)], []);
const oneApproval = (a: Partial<Approval>) => buildNeeds([], [approval(a)]);

describe('verdictFor, before any need', () => {
  it('says loading while the projects are unknown', () => {
    expect(verdictFor(input({ projects: undefined }))).toMatchObject({ lamp: 'off', head: 'Loading…', lead: '', rest: '' });
  });

  it('tells an owner with no project to add a repository', () => {
    const v = verdictFor(input({ projects: 0, owner: true }));
    expect(v.lamp).toBe('off');
    expect(v.head).toBe('No projects yet');
    expect(v.lead).toBe('');
    expect(v.rest).toBe(
      'Add a project below to choose a repository for onett to work on.',
    );
  });

  it('tells anyone else with no project to ask an owner', () => {
    const v = verdictFor(input({ projects: 0, owner: false }));
    expect(v.rest).toBe('Ask an owner to add a project.');
  });

  it('says nothing needs you and the line is paused', () => {
    expect(verdictFor(input({ paused: true, activeRuns: 2 }))).toMatchObject({
      lamp: 'run',
      head: 'Nothing needs you',
      lead: '',
      rest: 'The line is paused: no new runs start. 2 runs are active.',
    });
  });

  it('keeps the pause explanation alongside pending activity', () => {
    expect(verdictFor(input({ paused: true, activeRuns: undefined, activeRunsPending: true })).rest).toBe('The line is paused: no new runs start. Checking active runs…');
  });

  it('counts active runs when nothing needs you', () => {
    expect(verdictFor(input({ activeRuns: 1 })).rest).toBe('1 run is active.');
    expect(verdictFor(input({ activeRuns: 3 })).rest).toBe('3 runs are active.');
    expect(verdictFor(input({ activeRuns: 3 })).lamp).toBe('run');
  });

  it('says nothing is running when nothing needs you and nothing runs', () => {
    expect(verdictFor(input())).toMatchObject({ lamp: 'off', head: 'Nothing needs you', lead: '', rest: 'Nothing is running.' });
  });

  it('does not use cached rows as the active run count', () => {
    expect(verdictFor(input({ activeRuns: 0, activeRunsPresent: true })).rest).toBe('Last known runs are still listed below.');
  });

  it('does not call activity idle while either activity read is pending or unavailable', () => {
    expect(verdictFor(input({ activeRuns: undefined, activeRunsPending: true })).rest).toBe('Checking active runs…');
    expect(verdictFor(input({ runsLoaded: false, runListPending: true })).rest).toBe('Checking active runs…');
    expect(verdictFor(input({ activeRuns: undefined })).rest).toBe('Active runs unavailable.');
    expect(verdictFor(input({ runsLoaded: false })).rest).toBe('Could not load active runs.');
  });
});

describe('verdictFor, one row of the table per kind of top need', () => {
  it('a block of several tasks stops the work and names the cause', () => {
    const v = verdictFor(input({ needs: one({ count: 7, title: 'workspace setup failed', project: 'widgets' }) }));
    expect(v).toMatchObject({
      lamp: 'stop',
      head: 'Work is stopped on widgets',
      lead: '7 tasks on widgets are blocked:',
      rest: 'workspace setup failed.',
    });
  });

  it('a block of several tasks with four more needs says where to start', () => {
    const needs = buildNeeds(
      [problem({ count: 7, title: 'workspace setup failed', project: 'widgets' })],
      [approval({ id: 'a1' }), approval({ id: 'a2' }), approval({ id: 'a3' }), approval({ id: 'a4' })],
    );
    const v = verdictFor(input({ needs }));
    expect(v.head).toBe('Work is stopped on widgets');
    expect(v.lead).toBe('7 tasks on widgets are blocked:');
    expect(v.rest).toBe('workspace setup failed. Start there.');
  });

  it('one blocked task names its title and the age of the block', () => {
    const v = verdictFor(
      input({ needs: one({ count: 1, title: 'Fix login', tasks: [{ id: 't1', title: 'Fix login', attempts: 1, max_attempts: 3 }] }) }),
    );
    expect(v).toMatchObject({
      lamp: 'stop',
      head: '1 thing needs you',
      lead: 'A task on app has been blocked for 2h:',
      rest: 'Fix login.',
    });
  });

  it('ends with the pause when the line is paused and something needs you', () => {
    const v = verdictFor(input({ paused: true, needs: one({ count: 1, title: 'Disk full' }) }));
    expect(v.rest).toBe('Disk full.');
    expect(v.tail).toBe('The line is paused: no new runs start.');
  });

  it('one blocked task with no task list uses the problem title', () => {
    const v = verdictFor(input({ needs: one({ count: 1, title: 'Disk full' }) }));
    expect(v.rest).toBe('Disk full.');
  });

  it('one failing loop', () => {
    const v = verdictFor(
      input({
        needs: one({
          kind: 'failing_loops',
          title: '',
          count: 1,
          since: ago(3 * HOUR),
          loops: [{ name: 'nightly', fails: 1, since: ago(3 * HOUR) }],
        }),
      }),
    );
    expect(v).toMatchObject({
      lamp: 'stop',
      head: '1 thing needs you',
      lead: '1 loop on app has been failing for 3h.',
      rest: '',
    });
  });

  it('several failing loops count the loops listed', () => {
    const v = verdictFor(
      input({
        needs: one({
          kind: 'failing_loops',
          title: '',
          count: 2,
          since: ago(3 * HOUR),
          loops: [
            { name: 'nightly', fails: 2, since: ago(3 * HOUR) },
            { name: 'sweep', fails: 1, since: ago(HOUR) },
          ],
        }),
      }),
    );
    expect(v.lead).toBe('2 loops on app have been failing for 3h.');
    expect(v.rest).toBe('');
  });

  it('several failing loops with no loop list use the count', () => {
    const v = verdictFor(input({ needs: one({ kind: 'failing_loops', title: '', count: 3, since: ago(3 * HOUR) }) }));
    expect(v.lead).toBe('3 loops on app have been failing for 3h.');
  });

  it('a blocked goal names its title', () => {
    const v = verdictFor(input({ needs: one({ kind: 'blocked_goal', title: 'Ship billing', goal_id: 'g1' }) }));
    expect(v).toMatchObject({
      lamp: 'stop',
      head: '1 thing needs you',
      lead: 'A goal on app is blocked:',
      rest: 'Ship billing.',
    });
  });

  it('an approval waiting names its kind, its age and its title', () => {
    const v = verdictFor(input({ needs: oneApproval({ kind: 'merge_risky', title: 'Add login' }) }));
    expect(v).toMatchObject({
      lamp: 'call',
      head: '1 thing needs you',
      lead: 'Merge risky approval on app, asked 2h ago:',
      rest: 'Add login.',
    });
  });

  it('an approval title that already ends in a stop gets no second one', () => {
    const v = verdictFor(input({ needs: oneApproval({ title: 'Add login.' }) }));
    expect(v.rest).toBe('Add login.');
  });
});

describe('verdictFor, the rest of the sentence when more needs wait', () => {
  it('a single approval gives no "Start there"', () => {
    const v = verdictFor(input({ needs: oneApproval({ title: 'Add login' }) }));
    expect(v.rest).not.toContain('Start there');
  });

  it('two needs add "Start there" and one link', () => {
    const needs = buildNeeds([problem({ title: 'Disk full' })], [approval({})]);
    const v = verdictFor(input({ needs }));
    expect(v.head).toBe('2 things need you');
    expect(v.rest).toBe('Disk full. Start there.');
    expect(v.then).toEqual([{ label: 'Merge approval on app: Add login', target: 'need-approval:a1' }]);
    expect(v.more).toBe(0);
  });

  it('approval jump links use the cleaned merge title', () => {
    const needs = buildNeeds([problem({ title: 'Disk full' })], [approval({ title: 'Merge: Show elapsed time (#297)' })]);
    expect(verdictFor(input({ needs })).then[0].label).toBe('Merge approval on app: Show elapsed time (#297)');
  });

  it('a title ending in a full stop gets no extra one before "Start there"', () => {
    const needs = buildNeeds([problem({ title: 'Disk full.' })], [approval({})]);
    expect(verdictFor(input({ needs })).rest).toBe('Disk full. Start there.');
  });

  it('a single need has no links', () => {
    const v = verdictFor(input({ needs: one({ title: 'Disk full' }) }));
    expect(v.then).toEqual([]);
    expect(v.more).toBe(0);
  });

  it('five needs name all four that follow', () => {
    const v = verdictFor(input({ needs: many(5) }));
    expect(v.then).toHaveLength(4);
    expect(v.more).toBe(0);
  });

  it('seven needs name four and count two more', () => {
    const v = verdictFor(input({ needs: many(7) }));
    expect(v.then).toHaveLength(4);
    expect(v.more).toBe(2);
  });

  it('labels each kind in the order of the page', () => {
    const needs = buildNeeds(
      [
        problem({ key: 'b1', count: 7, project: 'widgets' }),
        problem({ key: 'l1', kind: 'failing_loops', count: 2, project: 'widgets', since: ago(3 * HOUR), loops: [{ name: 'a', fails: 3, since: ago(HOUR) }, { name: 'b', fails: 3, since: ago(HOUR) }] }),
        problem({ key: 'g1', kind: 'blocked_goal', project: 'widgets', since: ago(4 * HOUR) }),
        problem({ key: 'b2', count: 1, project: 'onett', since: ago(5 * HOUR) }),
      ],
      [approval({ project: 'onett' })],
    );
    expect(verdictFor(input({ needs })).then.map((l) => l.label)).toEqual([
      'Blocked on onett',
      '2 loops failing on widgets',
      'Goal blocked on widgets',
      'Merge approval on onett: Add login',
    ]);
  });

  it('puts the pause after the links', () => {
    const v = verdictFor(input({ paused: true, needs: many(2) }));
    expect(v.then).toHaveLength(1);
    expect(v.tail).toBe('The line is paused: no new runs start.');
  });
});

describe('verdictFor, when onett does not answer', () => {
  it('says it cannot reach onett, with a grey lamp, when the projects list failed', () => {
    const v = verdictFor(input({ projects: undefined, unreachable: true }));
    expect(v.lamp).toBe('off');
    expect(v.head).toBe('Cannot reach onett');
    expect(v.rest).toContain('tries again every 30 seconds');
  });

  it('keeps "Cannot tell what needs you" when only the problems or approvals failed to load', () => {
    const v = verdictFor(input({ failed: true }));
    expect(v.lamp).toBe('off');
    expect(v.head).toBe('Cannot tell what needs you');
  });

  it('tells a network failure or a 5xx from a refusal', () => {
    expect(isUnreachable(new TypeError('Failed to fetch'))).toBe(true);
    expect(isUnreachable(new ApiError(502, 'Bad Gateway'))).toBe(true);
    expect(isUnreachable(new ApiError(403, 'forbidden'))).toBe(false);
    expect(isUnreachable(null)).toBe(false);
  });
});
