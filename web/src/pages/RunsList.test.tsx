// @vitest-environment jsdom
// The Runs list: live runs above ended ones, why an ended run stopped, and the empty states.
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Run } from '../types';

const state = vi.hoisted(() => ({ runs: [] as Run[] }));
const NOW = vi.hoisted(() => Date.parse('2026-11-05T10:10:00Z'));

vi.mock('../lib/clock', () => ({ useNow: () => NOW }));
vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useRuns: () => ({ data: state.runs, isPending: false, error: null, refetch: () => {}, dataUpdatedAt: NOW }),
  useTask: () => ({ isSuccess: false, isError: false, data: undefined }),
  useProjects: () => ({ data: [] }),
}));

import { Runs, endedWhy } from './Runs';

const base = {
  id: 'run-1', task_id: '', project: 'onett', role: 'chief-of-staff', harness: 'claude', status: 'running',
  started_at: '2026-11-05T10:00:00Z', last_output_at: '2026-11-05T10:00:00Z', exit_code: 0, cost_usd: 0,
  input_tokens: 0, output_tokens: 0,
} as Run;
const running = base;
const failed: Run = {
  ...base, id: 'run-2', role: 'engineer', status: 'failed', ended_at: '2026-11-05T10:05:00Z',
  error: 'exit status 1: boom\nsecond line of the error',
};
const succeeded: Run = { ...base, id: 'run-3', status: 'succeeded', ended_at: '2026-11-05T10:05:00Z', summary: 'Added the thing.' };

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Runs />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  state.runs = [];
});

describe('Runs list', () => {
  it('splits live runs from ended ones, each under a heading with its count', () => {
    state.runs = [failed, running, succeeded];
    renderAt('/runs');
    const live = screen.getByRole('region', { name: 'Running now' });
    const done = screen.getByRole('region', { name: 'Ended' });
    expect(live.querySelector('.work-count')?.textContent).toBe('1');
    expect(done.querySelector('.work-count')?.textContent).toBe('2');
    expect(within(live).getByText('Chat with Chief of Staff')).toBeTruthy();
  });

  it('shows how long a live run has been quiet', () => {
    state.runs = [running];
    renderAt('/runs');
    const live = screen.getByRole('region', { name: 'Running now' });
    expect(within(live).getByText(/quiet for/)).toBeTruthy();
  });

  it('shows only the first line of a failed run error', () => {
    state.runs = [failed];
    renderAt('/runs');
    expect(screen.getByText('exit status 1: boom')).toBeTruthy();
    expect(screen.queryByText(/second line of the error/)).toBeNull();
  });

  it('has no Duration or Role column', () => {
    state.runs = [running, failed];
    renderAt('/runs');
    expect(screen.queryByRole('columnheader', { name: 'Duration' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Role' })).toBeNull();
    expect(screen.getAllByRole('columnheader', { name: 'Activity' })).toHaveLength(2);
  });

  it('says nothing matches, with a way to clear the filters, when a filter has no rows', () => {
    renderAt('/runs?status=failed');
    expect(screen.getByText('No runs match these filters.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Clear filters' })).toHaveLength(2);
  });
});

describe('endedWhy', () => {
  it('is empty for a succeeded run', () => {
    expect(endedWhy(succeeded, NOW)).toBe('');
  });

  it('is the first line of the error for a failed run', () => {
    expect(endedWhy(failed, NOW)).toBe('exit status 1: boom');
  });

  it('is a sentence for a cancelled run without an error', () => {
    expect(endedWhy({ ...base, status: 'cancelled', error: undefined }, NOW)).toBe('This run was cancelled.');
  });
});
