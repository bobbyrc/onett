// @vitest-environment jsdom
// The live run's card, with Cancel, used to sit on the home page under "Moving by itself". The home
// page now lists one compact row per task, so the card and its Cancel are on the task's page.
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Run } from '../types';
import { TaskDetail } from './TaskDetail';

const state = vi.hoisted(() => ({ runs: [] as unknown[], operate: true }));
const task = {
  id: 't1', role: 'senior-engineer', project: 'p', kind: 'feature', title: 'Fix the thing', body: '', priority: 2, source: 'chat',
  status: 'running', attempts: 1, max_attempts: 3, created_at: '2026-11-05T00:00:00Z', updated_at: '2026-11-05T06:00:00Z',
};

vi.mock('../components/LogViewer', () => ({ LogViewer: () => null }));
vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useTask: () => ({ data: { task, runs: state.runs, approvals: [], children: [] }, dataUpdatedAt: Date.parse('2026-11-05T07:00:00Z') }),
  usePausedProjects: () => [],
  useDeployments: () => ({ data: [], isError: false }),
}));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => state.operate }));
vi.mock('../lib/clock', () => ({ useNow: () => Date.parse('2026-11-05T07:00:00Z') }));

afterEach(() => {
  cleanup();
  state.operate = true;
});

const run = (over: Partial<Run>): Run =>
  ({ id: 'r1', task_id: 't1', project: 'p', role: 'senior-engineer', harness: 'claude', status: 'running', started_at: '2026-11-05T06:50:00Z', last_output_at: '2026-11-05T06:59:00Z', ...over }) as Run;
const show = (runs: Run[]) => {
  state.runs = runs;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TaskDetail />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('TaskDetail: the live run', () => {
  it('shows a running run as a card with how long it has run and Cancel', () => {
    show([run({})]);
    const card = document.querySelector('.task-live-runs .run-item') as HTMLElement;
    expect(card.textContent).toContain('10m');
    expect(card.querySelector('a')?.getAttribute('href')).toBe('/runs/r1');
    expect(card.querySelector('button')?.textContent).toBe('Cancel');
  });

  it('shows no card for a run that has ended, and no Cancel to someone who may not operate', () => {
    show([run({ status: 'succeeded', ended_at: '2026-11-05T06:55:00Z' })]);
    expect(document.querySelector('.task-live-runs')).toBeNull();
    cleanup();
    state.operate = false;
    show([run({})]);
    expect(document.querySelector('.task-live-runs .run-item')).not.toBeNull();
    expect(document.querySelector('.task-live-runs button')).toBeNull();
    expect(screen.getByText('Agent output')).toBeTruthy();
  });
});
