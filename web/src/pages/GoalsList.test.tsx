// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Goal, Task } from '../types';
import { Goals } from './Goals';

// What the list and the per-row detail queries answer; each test sets them.
const state = vi.hoisted(() => ({ goals: {} as unknown, detail: {} as unknown }));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useGoals: () => state.goals,
  useGoal: () => state.detail,
  useProjects: () => ({ data: [] }),
  useSetGoalStatus: () => ({ mutate: () => {}, isPending: false, error: null }),
}));

afterEach(cleanup);

const now = '2026-01-01T00:00:00Z';

function goal(over: Partial<Goal>): Goal {
  return {
    id: 'g1',
    project: 'onett',
    title: 'Ship the thing',
    body: '',
    status: 'active',
    conversation_id: 'c1',
    turns: 3,
    created_at: now,
    updated_at: now,
    ...over,
  };
}

function list(rows: Goal[]) {
  return { data: rows, isPending: false, isError: false, error: null, isSuccess: true, dataUpdatedAt: 0, refetch: () => {} };
}

function task(over: Partial<Task>): Task {
  return { id: 't', project: 'onett', kind: 'feature', title: 'A task', body: '', role: '', status: 'queued', priority: 0, source: '', attempts: 0, max_attempts: 3, created_at: now, updated_at: now, ...over } as Task;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Goals />
    </MemoryRouter>,
  );
}

describe('Goals list', () => {
  it('shows the first line of a blocked goal summary under its title', () => {
    state.goals = list([goal({ status: 'blocked', summary: 'Waiting on the vendor key\nThe second line' })]);
    state.detail = { isError: false, error: null, data: { goal: goal({}), tasks: [] } };
    renderAt('/goals');
    expect(screen.getByText('Waiting on the vendor key')).toBeTruthy();
    expect(screen.queryByText('The second line')).toBeNull();
  });

  it('says how many turns a goal has made no progress', () => {
    state.goals = list([goal({ stalled_turns: 2 })]);
    state.detail = { isError: false, error: null, data: { goal: goal({}), tasks: [] } };
    renderAt('/goals');
    expect(screen.getByText('No progress for 2 turns.')).toBeTruthy();
  });

  it('shows the progress of each goal from its tasks', () => {
    state.goals = list([goal({})]);
    state.detail = {
      isError: false,
      error: null,
      data: { goal: goal({}), tasks: [task({ status: 'done' }), task({ status: 'running' }), task({ status: 'queued' })] },
    };
    renderAt('/goals');
    expect(screen.getByText('1 of 3 tasks done · 1 moving · 1 queued')).toBeTruthy();
  });

  it('shows a loading status while the list is pending', () => {
    state.goals = { data: undefined, isPending: true, isError: false, error: null, isSuccess: false, dataUpdatedAt: 0, refetch: () => {} };
    renderAt('/goals');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Loading goals…');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says nothing matches a filter, and Clear filters shows the unfiltered empty text again', () => {
    state.goals = list([]);
    renderAt('/goals?status=done');
    expect(screen.getByText(/No goals match these filters\./)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    expect(screen.getByText(/No goals yet\./)).toBeTruthy();
  });
});
