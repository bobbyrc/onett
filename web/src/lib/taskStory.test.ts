import { describe, expect, it } from 'vitest';
import type { Approval, Deployment, Run, Task } from '../types';
import { taskStory } from './taskStory';

const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 't1',
    role: 'senior-engineer',
    project: 'p',
    kind: 'feature',
    title: 'T',
    body: '',
    priority: 2,
    source: 'chat',
    status: 'done',
    attempts: 1,
    max_attempts: 3,
    created_at: '2026-11-05T00:00:00Z',
    updated_at: '2026-11-05T05:00:00Z',
    ...over,
  }) as Task;

const run = (over: Partial<Run>): Run =>
  ({
    id: 'r1',
    role: 'senior-engineer',
    harness: 'claude',
    status: 'succeeded',
    started_at: '2026-11-05T01:00:00Z',
    ended_at: '2026-11-05T01:02:00Z',
    ...over,
  }) as Run;

const approval = (over: Partial<Approval>): Approval =>
  ({
    id: 'a1',
    task_id: 't1',
    project: 'p',
    kind: 'merge',
    title: 'Merge',
    reason: '',
    status: 'pending',
    created_at: '2026-11-05T02:00:00Z',
    ...over,
  }) as Approval;

const deploy = (over: Partial<Deployment>): Deployment =>
  ({
    id: 'd1',
    project: 'p',
    ref: 'main',
    provider_id: 'x',
    state: 'healthy',
    started_at: '2026-11-05T03:00:00Z',
    updated_at: '2026-11-05T03:10:00Z',
    ...over,
  }) as Deployment;

const story = (o: Partial<Parameters<typeof taskStory>[0]> = {}) =>
  taskStory({ task: task(), runs: [], approvals: [], deployments: [], sourceText: 'chat', ...o });

describe('taskStory', () => {
  it('orders the entries by time, oldest first', () => {
    const entries = story({
      task: task({ status: 'done', updated_at: '2026-11-05T09:00:00Z' }),
      runs: [run({ id: 'r2', started_at: '2026-11-05T04:00:00Z', ended_at: '2026-11-05T04:01:00Z' }), run({})],
    });
    expect(entries.map((e) => e.key)).toEqual(['created', 'run-r1', 'run-r2', 'now']);
  });

  it('numbers runs in start order and says how long a finished run took', () => {
    const entries = story({ runs: [run({ id: 'r2', started_at: '2026-11-05T04:00:00Z', ended_at: '2026-11-05T04:01:30Z', status: 'failed', error: 'boom\nmore' })], task: task({ status: 'failed' }) });
    const r = entries.find((e) => e.key === 'run-r2');
    expect(r?.text).toBe('Run 1 failed · Senior Engineer · 1m 30s');
    expect(r?.tone).toBe('danger');
    expect(r?.detail).toBe('boom');
    expect(r?.href).toBe('/runs/r2');
    expect(r?.link).toBe('Open run');
  });

  it('shows a running run as started, and a succeeded run with its summary', () => {
    const running = story({ runs: [run({ id: 'r3', status: 'running', ended_at: undefined })] }).find((e) => e.key === 'run-r3');
    expect(running).toMatchObject({ text: 'Senior Engineer started run 1', tone: 'info' });
    const done = story({ runs: [run({ summary: '\n  Shipped the fix  \nmore' })] }).find((e) => e.key === 'run-r1');
    expect(done).toMatchObject({ text: 'Run 1 succeeded · Senior Engineer · 2m 00s', tone: 'ok', detail: 'Shipped the fix' });
  });

  it('cuts a long run detail to 200 characters', () => {
    const long = 'x'.repeat(300);
    const e = story({ runs: [run({ status: 'timed_out', error: long })] }).find((x) => x.key === 'run-r1');
    expect(e?.detail).toHaveLength(200);
    expect(e?.detail?.endsWith('…')).toBe(true);
  });

  it('tells an approval asked and decided with its note', () => {
    const entries = story({
      approvals: [approval({ status: 'approved', decided_at: '2026-11-05T02:30:00Z', note: 'looks good' })],
    });
    expect(entries.map((e) => [e.key, e.text, e.detail])).toEqual([
      ['created', 'Queued from chat', undefined],
      ['a1-asked', 'onett asked for your approval: Merge', undefined],
      ['a1-decided', 'Approved', 'looks good'],
      ['now', 'Done', undefined],
    ]);
  });

  it('shows a rejected approval as danger', () => {
    const e = story({ approvals: [approval({ status: 'rejected', decided_at: '2026-11-05T02:30:00Z' })] }).find((x) => x.key === 'a1-decided');
    expect(e).toMatchObject({ text: 'Rejected', tone: 'danger' });
  });

  it('a rolled back deploy links to its incident task', () => {
    const entries = story({
      deployments: [deploy({ state: 'rolled_back', notes: 'health 500\nretry', incident_task_id: 'inc9' })],
    });
    expect(entries.find((e) => e.key === 'd1-end')).toMatchObject({
      text: 'The health check failed and the release was rolled back',
      tone: 'danger',
      detail: 'health 500',
      href: '/tasks/inc9',
      link: 'Open incident task',
    });
    expect(entries.map((e) => e.key)).toContain('d1-start');
  });

  it('a verifying deploy is dated when it began verifying', () => {
    const e = story({ deployments: [deploy({ state: 'verifying', verifying_since: '2026-11-05T03:05:00Z' })] }).find((x) => x.key === 'd1-verifying');
    expect(e).toMatchObject({ at: '2026-11-05T03:05:00Z', tone: 'info' });
  });

  it('drops an entry whose time does not parse', () => {
    const entries = story({ task: task({ status: 'done', created_at: 'not a time' }) });
    expect(entries.map((e) => e.key)).toEqual(['now']);
  });

  it('ends a blocked task on the reason it is blocked', () => {
    const entries = story({ task: task({ status: 'blocked', blocked_cause: 'CI failed', blocked_at: '2026-11-05T06:00:00Z' }) });
    expect(entries.at(-1)).toMatchObject({ key: 'now', text: 'Blocked: CI failed', tone: 'danger', at: '2026-11-05T06:00:00Z' });
  });

  it('keeps the blocked entry last when its time is earlier than the task was created', () => {
    const entries = story({ task: task({ status: 'blocked', blocked_cause: 'CI failed', created_at: '2026-11-05T00:00:00Z', blocked_at: '2026-10-01T00:00:00Z' }) });
    expect(entries.at(-1)).toMatchObject({ key: 'now', text: 'Blocked: CI failed' });
    expect(entries[0]).toMatchObject({ key: 'created' });
  });

  it.each([
    ['cancelled', 'Cancelled', 'muted'],
    ['failed', 'Failed', 'danger'],
  ] as const)('ends a %s task with its own word', (status, text, tone) => {
    expect(story({ task: task({ status }) }).at(-1)).toMatchObject({ text, tone });
  });

  it('ends a queued task that has run before on being queued again', () => {
    const entries = story({ task: task({ status: 'queued' }), runs: [run({ status: 'failed', error: 'boom' })] });
    expect(entries.at(-1)).toMatchObject({ text: 'Queued again' });
  });

  it('has no now entry for a queued task that has not run', () => {
    const entries = story({ task: task({ status: 'queued' }) });
    expect(entries.find((e) => e.key === 'now')).toBeUndefined();
  });
});
