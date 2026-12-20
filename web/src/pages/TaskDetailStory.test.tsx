// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Approval, Run, Task } from '../types';
import { TaskDetail } from './TaskDetail';

const state = vi.hoisted(() => ({ task: {} as unknown, runs: [] as unknown[], approvals: [] as unknown[], operate: true }));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useTask: () => ({ data: { task: state.task, runs: state.runs, approvals: state.approvals, children: [] }, dataUpdatedAt: Date.parse('2026-11-05T07:00:00Z') }),
  usePausedProjects: () => [],
  useDeployments: () => ({ data: [], isError: false }),
}));
vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: () => state.operate,
}));
vi.mock('../lib/clock', () => ({ useNow: () => Date.parse('2026-11-05T07:00:00Z') }));

afterEach(() => {
  cleanup();
  state.operate = true;
  state.runs = [];
  state.approvals = [];
});

const base = {
  id: 't1',
  role: 'senior-engineer',
  project: 'p',
  kind: 'feature',
  title: 'T',
  body: '',
  priority: 2,
  source: 'chat',
  attempts: 1,
  max_attempts: 3,
  created_at: '2026-11-05T00:00:00Z',
  updated_at: '2026-11-05T06:00:00Z',
};
const show = (over: Partial<Task>) => {
  state.task = { ...base, ...over };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TaskDetail />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('TaskDetail journey and story', () => {
  it('a blocked task shows its journey, why it stopped, both choices and a story ending on the block', () => {
    show({ status: 'blocked', blocked_cause: 'CI failed', blocked_at: '2026-11-05T06:00:00Z' });
    expect(within(screen.getByRole('list', { name: 'Progress' })).getAllByRole('listitem')).toHaveLength(9);
    expect(screen.getByText('Blocked', { selector: '.task-pill' })).toBeTruthy();
    expect(screen.getByText(/Puts the task back in the queue with its attempts reset/)).toBeTruthy();
    expect(screen.getByText(/Stops the task: its live runs stop/)).toBeTruthy();
    const items = document.querySelectorAll('.story-item');
    expect(items[items.length - 1].textContent).toContain('Blocked: CI failed');
  });

  it('a done task shows its run, its approval with the note, and no Decided approvals section', () => {
    state.runs = [
      { id: 'r1', role: 'senior-engineer', harness: 'claude', status: 'succeeded', started_at: '2026-11-05T01:00:00Z', ended_at: '2026-11-05T01:02:00Z', summary: 'Done' },
    ] as Run[];
    state.approvals = [
      {
        id: 'a1',
        task_id: 't1',
        project: 'p',
        kind: 'merge',
        title: 'Merge',
        reason: '',
        status: 'approved',
        note: 'Ship it',
        created_at: '2026-11-05T01:30:00Z',
        decided_at: '2026-11-05T01:31:00Z',
      },
    ] as Approval[];
    show({ status: 'done' });
    expect(screen.getByText(/^Run 1 succeeded/)).toBeTruthy();
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.getByText('Ship it')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Decided approvals' })).toBeNull();
  });

  it('a viewer sees no retry or cancel control, only the operator note', () => {
    state.operate = false;
    show({ status: 'blocked', blocked_reason: 'CI failed' });
    expect(screen.getByText('Only an operator can retry or cancel this task.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel task' })).toBeNull();
  });
});
