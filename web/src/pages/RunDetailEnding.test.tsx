// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogLine, Run, Task } from '../types';
import { RunDetail } from './RunDetail';

const state = vi.hoisted(() => ({ run: {} as unknown, task: {} as unknown, runs: [] as unknown[], lines: [] as unknown[], operate: true }));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useRun: () => ({ data: state.run, dataUpdatedAt: 0 }),
  useTask: () => ({ data: { task: state.task, runs: state.runs, approvals: [], children: [] } }),
  useStats: () => ({ data: { holds: [] } }),
  useCancelRun: () => ({ mutate: () => {}, isPending: false, error: null }),
  useRetryTask: () => ({ mutate: () => {}, isPending: false, error: null }),
}));
vi.mock('../runLogs', () => ({ useRunLogLines: () => ({ lines: state.lines, loading: false }) }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => state.operate }));

afterEach(() => {
  cleanup();
  state.operate = true;
  state.runs = [];
  state.lines = [];
});

const baseRun: Run = {
  id: 'r1', task_id: 't1', project: 'p', role: 'senior-engineer', harness: 'claude', status: 'failed',
  started_at: '2026-11-05T10:00:00Z', ended_at: '2026-11-05T10:30:00Z', last_output_at: '2026-11-05T10:30:00Z',
  exit_code: 1, cost_usd: 0, input_tokens: 0, output_tokens: 0, error: 'exit status 1: boom',
};
const baseTask = { id: 't1', role: 'senior-engineer', project: 'p', kind: 'feature', title: 'T', body: '', priority: 2, source: 'chat', attempts: 1, max_attempts: 3, created_at: '', updated_at: '' };
const show = (run: Partial<Run>, task: Partial<Task> = { status: 'blocked' }) => {
  state.run = { ...baseRun, ...run };
  state.task = { ...baseTask, ...task };
  return render(
    <MemoryRouter initialEntries={['/runs/r1']}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetail />} />
      </Routes>
    </MemoryRouter>,
  );
};
const line = (seq: number, kind: LogLine['kind'], text: string): LogLine => ({ run_id: 'r1', seq, kind, text, time: '2026-11-05T10:00:00Z' });

describe('Run detail ending note', () => {
  it('"Show in log" unticks Follow, marks the error line and focuses it', () => {
    state.lines = [
      ...Array.from({ length: 150 }, (_, i) => line(i + 1, 'text', `step ${i}`)),
      line(151, 'error', 'exit status 1: boom'),
      ...Array.from({ length: 100 }, (_, i) => line(152 + i, 'text', `cleanup ${i}`)),
    ];
    show({});
    const follow = screen.getByRole('checkbox', { name: 'Follow' }) as HTMLInputElement;
    expect(follow.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show in log' }));
    expect(follow.checked).toBe(false);
    const row = document.querySelector('[data-seq="151"]') as HTMLElement;
    expect(row.classList.contains('is-marked')).toBe(true);
    expect(document.activeElement).toBe(row);
    expect(document.querySelectorAll('.is-marked')).toHaveLength(1);
  });

  it('offers no "Show in log" when the log has no error or denial line', () => {
    state.lines = [line(1, 'text', 'hello')];
    show({});
    expect(screen.queryByRole('button', { name: 'Show in log' })).toBeNull();
  });

  it('shows Retry to an operator when the task is blocked, and not to a viewer', () => {
    show({});
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    cleanup();
    state.operate = false;
    show({});
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open task' })).toBeTruthy();
  });

  it('points to the newest run instead of Retry when the task holds a later run', () => {
    state.runs = [{ ...baseRun, id: 'r2', started_at: '2026-11-05T11:00:00Z' }];
    show({});
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Newest run' }).getAttribute('href')).toBe('/runs/r2');
  });

  it('says rate limited, not cancelled, for a rate-limited run', () => {
    show({ status: 'cancelled', error: 'rate limited: try later' });
    expect(screen.getByText('rate limited')).toBeTruthy();
    expect(screen.queryByText('cancelled')).toBeNull();
    expect(screen.getByText('Rate limited')).toBeTruthy();
  });

  it('shows the summary of a succeeded run, and no note without one', () => {
    show({ status: 'succeeded', error: undefined, summary: 'Added the thing.' }, { status: 'done' });
    expect(screen.getByText('Succeeded')).toBeTruthy();
    expect(screen.getByText('Added the thing.')).toBeTruthy();
    cleanup();
    show({ status: 'succeeded', error: undefined, summary: undefined }, { status: 'done' });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('links a chat run to its conversation', () => {
    show({ task_id: '', conversation_id: 'c1' });
    expect(screen.getAllByRole('link', { name: /conversation/i }).some((a) => a.getAttribute('href') === '/chat/c1')).toBe(true);
  });
});
