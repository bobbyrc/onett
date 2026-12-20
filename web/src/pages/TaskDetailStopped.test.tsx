// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Run, Task } from '../types';
import { TaskDetail, cancelledText, runsEmptyText } from './TaskDetail';

const state = vi.hoisted(() => ({ task: {} as unknown, runs: [] as unknown[], operate: true }));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useTask: () => ({ data: { task: state.task, runs: state.runs, approvals: [], children: [] }, dataUpdatedAt: Date.parse('2026-11-05T04:00:00Z') }),
  usePausedProjects: () => [],
}));
vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: () => state.operate,
}));
vi.mock('../lib/clock', () => ({ useNow: () => Date.parse('2026-11-05T04:00:00Z') }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  state.operate = true;
  state.runs = [];
});

const base = { id: 't1', role: 'senior-engineer', project: 'p', kind: 'feature', title: 'T', body: '', priority: 2, source: 'chat', attempts: 1, max_attempts: 3, created_at: '2026-11-05T00:00:00Z', updated_at: '2026-11-05T04:00:00Z' };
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

describe('cancelledText', () => {
  it('capitalises the rest of a "cancelled: " reason', () => {
    expect(cancelledText('cancelled: it waited for task x')).toBe('It waited for task x');
  });
  it('says the task was blocked when the reason is something else', () => {
    expect(cancelledText('CI failed')).toBe('It was blocked when it was cancelled: CI failed');
  });
  it('says no reason was recorded when there is none', () => {
    expect(cancelledText(undefined)).toBe('No reason was recorded.');
    expect(cancelledText('  ')).toBe('No reason was recorded.');
  });
});

describe('Runs empty text', () => {
  it('keeps the queued wording only for queued tasks', () => {
    expect(runsEmptyText('queued')).toMatch(/^No runs yet/);
    for (const s of ['blocked', 'cancelled', 'failed', 'done']) expect(runsEmptyText(s)).toBe('No agent ran this task.');
  });
  it('shows it in the Runs box', () => {
    show({ status: 'cancelled' });
    expect(screen.getByText('No agent ran this task.')).toBeTruthy();
  });
});

describe('TaskDetail stopped tasks', () => {
  it('shows a Stopped section with the cancel reason', () => {
    show({ status: 'cancelled', blocked_reason: 'cancelled: it waited' });
    expect(screen.getByRole('heading', { name: 'Stopped' })).toBeTruthy();
    expect(screen.getByText('Cancelled.', { selector: '.task-now strong' })).toBeTruthy();
    expect(screen.getByText('It waited')).toBeTruthy();
    expect(screen.queryByText('Needs you')).toBeNull();
  });
  it('shows the newest run error of a failed task', () => {
    state.runs = [
      { id: 'r1', role: 'senior-engineer', status: 'failed', started_at: '2026-11-05T01:00:00Z', error: 'old error' },
      { id: 'r2', role: 'senior-engineer', status: 'failed', started_at: '2026-11-05T02:00:00Z', error: 'new error' },
      { id: 'r3', role: 'senior-engineer', status: 'failed', started_at: '2026-11-05T03:00:00Z' },
    ] as Run[];
    show({ status: 'failed' });
    expect(screen.getByText('Failed after its attempts.', { selector: '.task-now strong' })).toBeTruthy();
    expect(screen.getByText('new error', { selector: '.blocked-reason-text' })).toBeTruthy();
  });
  it('shows blocked time and the error, with the Overview toggle words', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60);
    show({ status: 'blocked', blocked_reason: 'CI failed', blocked_detail: 'FAIL\nFAIL', blocked_at: '2026-11-05T01:00:00Z' });
    expect(screen.getByText('Blocked 3h ago.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show full error' })).toBeTruthy();
  });
  it('has no error toggle when the error fits', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(40);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60);
    show({ status: 'blocked', blocked_reason: 'CI failed', blocked_detail: 'FAIL' });
    expect(screen.queryByRole('button', { name: 'Show full error' })).toBeNull();
  });
  it('tells a viewer only an operator can act', () => {
    state.operate = false;
    show({ status: 'blocked', blocked_reason: 'CI failed' });
    expect(screen.getByRole('heading', { name: 'Waiting on an operator' })).toBeTruthy();
    expect(screen.getByText('Only an operator can retry or cancel this task.')).toBeTruthy();
  });
});
