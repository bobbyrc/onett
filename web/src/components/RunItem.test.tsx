// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Run } from '../types';
import { RunItem } from './RunItem';

vi.mock('../auth', () => ({ useCan: () => true }));
vi.mock('../queries', () => ({
  useTask: () => ({ data: undefined }),
  useCancelRun: () => ({ isPending: false, error: null, mutate: vi.fn() }),
}));

afterEach(cleanup);

describe('RunItem', () => {
  it('keeps run details available and disables cancellation for stale data', () => {
    const run = {
      id: 'run-1', task_id: 'task-1', project: 'alpha', role: 'senior-engineer', harness: 'fake', status: 'running',
      started_at: new Date().toISOString(), last_output_at: '', exit_code: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0,
    } satisfies Run;
    render(<MemoryRouter><RunItem run={run} scale={0} now={Date.now()} actionsDisabled /></MemoryRouter>);

    expect(screen.getByRole('link', { name: 'Loading task…' }).getAttribute('href')).toBe('/runs/run-1');
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(true);
  });
});
