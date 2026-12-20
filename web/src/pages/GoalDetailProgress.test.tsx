// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Goal, Task } from '../types';
import { GoalDetail } from './GoalDetail';

const state = vi.hoisted(() => ({ detail: {} as unknown }));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useGoal: () => state.detail,
  useSetGoalStatus: () => ({ mutate: () => {}, isPending: false, error: null }),
}));

afterEach(cleanup);

const now = '2026-01-01T00:00:00Z';

const goal: Goal = {
  id: 'g1',
  project: 'onett',
  title: 'Ship the thing',
  body: '',
  status: 'active',
  conversation_id: 'c1',
  turns: 3,
  created_at: now,
  updated_at: now,
};

function task(over: Partial<Task>): Task {
  return { id: 't', project: 'onett', kind: 'feature', title: 'A task', body: '', role: '', status: 'queued', priority: 0, source: '', attempts: 0, max_attempts: 3, created_at: now, updated_at: now, ...over } as Task;
}

function renderWith(tasks: Task[]) {
  state.detail = { isError: false, error: null, data: { goal, tasks }, dataUpdatedAt: 0, refetch: () => {} };
  return render(
    <MemoryRouter initialEntries={['/goals/g1']}>
      <Routes>
        <Route path="/goals/:id" element={<GoalDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Goal detail progress', () => {
  it('sums the tasks into one sentence', () => {
    renderWith([
      task({ id: 'a', status: 'done', title: 'Done one' }),
      task({ id: 'b', status: 'blocked', title: 'Stuck one', blocked_cause: 'Tests keep failing' }),
      task({ id: 'c', status: 'awaiting_approval', title: 'Approve one' }),
      task({ id: 'd', status: 'running', title: 'Running one' }),
    ]);
    expect(screen.getByText('1 of 4 tasks done · 1 stopped · 1 waiting for you · 1 moving')).toBeTruthy();
  });

  it('lists the blocked task before the awaiting one, each with its reason', () => {
    renderWith([
      task({ id: 'c', status: 'awaiting_approval', title: 'Approve one' }),
      task({ id: 'b', status: 'blocked', title: 'Stuck one', blocked_cause: 'Tests keep failing' }),
    ]);
    expect(screen.getByRole('heading', { name: 'What is holding it up' })).toBeTruthy();
    const rows = Array.from(document.querySelectorAll('.goal-holding > li'));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Stuck one');
    expect(rows[0].textContent).toContain('Tests keep failing');
    expect(rows[1].textContent).toContain('Approve one');
    expect(rows[1].textContent).toContain('Waiting for your merge approval.');
  });

  it('leaves out the holding heading when no task is blocked or awaiting approval', () => {
    renderWith([task({ id: 'a', status: 'done' }), task({ id: 'd', status: 'running' })]);
    expect(screen.queryByRole('heading', { name: 'What is holding it up' })).toBeNull();
  });

  it('gives each task row a stage image named by its place', () => {
    renderWith([task({ id: 'd', status: 'running' }), task({ id: 'q', status: 'queued' })]);
    expect(screen.getAllByRole('img', { name: /^Stage/ })).toHaveLength(2);
  });
});
