// @vitest-environment jsdom
// A task stopped by a failed release: the task's page shows the card the Inbox shows for it
// ("A release was rolled back": what happened, now, what to do next), with no Acknowledge, then
// Retry and Cancel with their explanations.
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskDetail } from './TaskDetail';

const state = vi.hoisted(() => ({ operate: true }));
const task = {
  id: 't1', role: 'senior-engineer', project: 'p', kind: 'feature', title: 'Ship the exporter', body: '', priority: 2, source: 'chat',
  status: 'blocked', attempts: 1, max_attempts: 3, pr_number: 61, merge_sha: 'c0ffee1',
  blocked_reason: 'release failed: health check failed; rolled back to a1b2c3d; incident task inc9', blocked_at: '2026-11-05T06:00:00Z',
  created_at: '2026-11-05T00:00:00Z', updated_at: '2026-11-05T06:00:00Z',
};

vi.mock('../components/LogViewer', () => ({ LogViewer: () => null }));
vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useTask: () => ({ data: { task, runs: [], approvals: [], children: [] }, dataUpdatedAt: Date.parse('2026-11-05T07:00:00Z') }),
  usePausedProjects: () => [],
  useDeployments: () => ({ data: [], isError: false }),
}));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => state.operate }));
vi.mock('../lib/clock', () => ({ useNow: () => Date.parse('2026-11-05T07:00:00Z') }));

afterEach(() => {
  cleanup();
  state.operate = true;
});

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TaskDetail />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('TaskDetail: a rolled-back release', () => {
  it('shows the rollback card with its three parts, the incident task, and no Acknowledge', () => {
    show();
    const card = document.querySelector('.task-needs .dec') as HTMLElement;
    expect(within(card).getByRole('heading', { name: 'A release was rolled back' })).toBeTruthy();
    for (const part of ['What happened', 'Now', 'What to do next']) expect(within(card).getByText(part)).toBeTruthy();
    expect(card.textContent).toContain('a1b2c3d');
    expect(within(card).getByRole('link', { name: 'Open the incident task' }).getAttribute('href')).toBe('/tasks/inc9');
    expect(screen.queryByText(/Acknowledge/)).toBeNull();
    expect(within(card).queryByRole('link', { name: 'Open task' })).toBeNull();
    expect(screen.getByText('Rolled back', { selector: '.task-pill' })).toBeTruthy();
  });

  it('follows it with Retry and Cancel and their explanations, for an operator only', () => {
    show();
    const card = document.querySelector('.task-needs .dec') as HTMLElement;
    expect(within(card).getByText(/Puts the task back in the queue with its attempts reset/)).toBeTruthy();
    expect(within(card).getByText(/Stops the task: its live runs stop/)).toBeTruthy();
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Retry', 'Cancel task']));
    cleanup();
    state.operate = false;
    show();
    expect(screen.getByText('Only an operator can retry or cancel this task.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel task' })).toBeNull();
  });

  it('marks the journey passed through Merge, stopped at Deploy with "Rolled back", ending in Live', () => {
    show();
    const steps = [...document.querySelectorAll('.journey-step')];
    expect(steps.slice(0, 6).every((s) => s.classList.contains('is-passed'))).toBe(true);
    expect(steps[6].classList.contains('is-stopped')).toBe(true);
    expect(steps[6].textContent).toContain('Rolled back');
    expect(steps[8].textContent).toContain('Live');
  });
});
