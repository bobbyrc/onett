// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Problem, Task, TaskDetail } from '../types';
import { ProblemCard } from './ProblemCard';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

beforeEach(() => vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch'))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = Date.parse('2026-01-02T00:00:00Z');
const problem = (over: Partial<Problem> = {}): Problem => ({
  kind: 'blocked_tasks',
  project: 'onett',
  key: 'p1',
  title: 'checks failed',
  detail: 'exit status 2',
  count: 1,
  since: '2026-01-01T10:00:00Z',
  tasks: [{ id: 't1', title: 'Fix it', attempts: 2, max_attempts: 3 }],
  ...over,
});

function show(p: Problem, blockedReason?: string, seedTask = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const task = { id: 't1', title: 'Fix it', project: 'onett', blocked_reason: blockedReason ?? 'checks failed' } as unknown as Task;
  if (seedTask) client.setQueryData(keys.task('t1'), { task, runs: [], approvals: [], children: [] } as TaskDetail);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ProblemCard problem={p} now={NOW} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProblemCard', () => {
  it('offers retry, open and cancel for one blocked task, with the error text', () => {
    show(problem());
    expect(screen.getByText('exit status 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry task' })).toBeTruthy();
    expect(screen.getByRole('link', { name: "Open the task's whole story" }).getAttribute('href')).toBe('/tasks/t1');
    expect(screen.getByRole('button', { name: 'Cancel task' })).toBeTruthy();
  });

  it('explains a release failure and has no cancel', () => {
    show(problem(), 'release failed: health check failed; rolled back to v1.2; incident task inc9');
    expect(screen.getByText('rolled back to', { exact: false })).toBeTruthy();
    expect(screen.getByText('v1.2')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the incident task' }).getAttribute('href')).toBe('/tasks/inc9');
    expect(screen.queryByRole('button', { name: /Cancel/ })).toBeNull();
    expect(screen.queryByText(/Acknowledge/)).toBeNull();
  });

  it('retries a group, all or the listed ones', () => {
    const tasks = [1, 2, 3].map((n) => ({ id: `t${n}`, title: `T${n}`, attempts: 1, max_attempts: 3 }));
    show(problem({ count: 3, tasks }));
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry all 3' })).toBeTruthy();
    cleanup();
    show(problem({ count: 3, tasks: tasks.slice(0, 2) }));
    expect(screen.getByRole('button', { name: 'Retry 2 of 3' })).toBeTruthy();
  });

  it('links failing loops to Loops', () => {
    show(problem({ kind: 'failing_loops', count: 1, tasks: undefined, loops: [{ name: 'pr_shepherd', fails: 3, since: '2026-01-01T10:00:00Z' }] }));
    expect(screen.getByText(/PR Shepherd: 3 failed runs in a row/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Loops' }).getAttribute('href')).toBe('/loops');
  });

  it('links a blocked goal to the goal', () => {
    show(problem({ kind: 'blocked_goal', tasks: undefined, goal_id: 'g1', detail: '' }));
    expect(screen.getByText('No reason was recorded.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open goal' }).getAttribute('href')).toBe('/goals/g1');
  });

  it('shows the first and last line of an error on separate lines, in monospace', () => {
    show(problem({ detail: 'first line\nlast line' }));
    const pre = document.querySelector('pre.dec-cmd');
    expect(pre?.textContent).toBe('first line\nlast line');
  });

  it('shows the error of a group, with each listed task and its attempts', () => {
    const tasks = [1, 2].map((n) => ({ id: `t${n}`, title: `T${n}`, attempts: n, max_attempts: 3 }));
    show(problem({ count: 7, title: 'stuck on the build', detail: 'exit status 2: go vet failed', tasks }));
    expect(screen.getByText('7 tasks stopped for the same reason.')).toBeTruthy();
    expect(document.querySelector('pre.dec-cmd')?.textContent).toBe('exit status 2: go vet failed');
    expect(screen.getByRole('link', { name: 'T2' }).getAttribute('href')).toBe('/tasks/t2');
    expect(document.body.textContent).toContain('attempt 2 of 3');
    expect(screen.getByRole('link', { name: 'Open tasks' }).getAttribute('href')).toBe('/tasks?project=onett&status=blocked');
  });

  it('uses the problem title as the reason when one blocked task is not loaded and has no error', () => {
    show(problem({ detail: '', title: 'fix the thing' }), undefined, false);
    expect(screen.getByText('fix the thing', { selector: 'p' })).toBeTruthy();
    expect(document.querySelector('pre.dec-cmd')).toBeNull();
  });

  it('counts the failed runs of each failing loop', () => {
    const loops = ['issue_intake', 'pr_shepherd'].map((name) => ({ name, fails: 13, since: '2026-01-01T10:00:00Z' }));
    show(problem({ kind: 'failing_loops', count: 2, tasks: undefined, loops, detail: 'timeout' }));
    expect(screen.getAllByText(/13 failed runs in a row/)).toHaveLength(2);
    expect(document.querySelector('pre.dec-cmd')?.textContent).toBe('timeout');
  });
});
