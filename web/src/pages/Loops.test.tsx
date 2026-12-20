// @vitest-environment jsdom
// Tests the Loops page's table: order, states, the filter chips, the empty texts and the run button.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { LoopView } from '../types';
import { Loops } from './Loops';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const at = (ms: number) => new Date(ms).toISOString();

const state = vi.hoisted(() => ({
  loops: [] as LoopView[],
  paused: false,
  operator: false,
}));
const run = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useLoops: () => ({ data: state.loops, isSuccess: true, isPending: false, isError: false, error: null }),
  useProjects: () => ({ data: [], isSuccess: true, isPending: false, isError: false, error: null }),
  useControl: () => ({ data: { paused: state.paused, pause: null } }),
  // usePausedProjects reads useProjects inside queries.ts, so the mock must replace it directly.
  usePausedProjects: () => [],
  useRunLoop: () => ({ mutate: run.mutate, isPending: false, isSuccess: false, variables: undefined }),
}));

vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: () => state.operator,
}));

vi.mock('../lib/clock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/clock')>()),
  useNow: () => NOW,
}));

afterEach(cleanup);

beforeEach(() => {
  state.paused = false;
  state.operator = false;
  run.mutate.mockReset();
  state.loops = [];
});

function Where() {
  return <p data-testid="where">{useLocation().search}</p>;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Loops />
      <Where />
    </MemoryRouter>,
  );
}

function loop(over: Partial<LoopView>): LoopView {
  return { name: 'issue_intake', project: 'onett', enabled: true, every: '30s', last_run_at: at(NOW - 10_000), ...over };
}

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('Loops page', () => {
  it('puts a failing loop first, with its state and its error', () => {
    state.loops = [
      loop({ name: 'friction', project: 'onett' }),
      loop({ name: 'issue_intake', project: 'onett', last_error: 'git push rejected' }),
    ];
    renderAt('/loops');
    const rows = bodyRows();
    expect(rows[0].textContent).toContain('Issue Intake');
    expect(within(rows[0]).getByText('Failed')).toBeTruthy();
    expect(within(rows[0]).getByText('git push rejected')).toBeTruthy();
  });

  it('shows a loop two intervals overdue as Late, with was due', () => {
    // A 30s loop's grace is the two-minute floor, so ten minutes since its last run is late.
    state.loops = [loop({ every: '30s', last_run_at: at(NOW - 600_000) })];
    renderAt('/loops');
    const row = bodyRows()[0];
    expect(within(row).getByText('Late')).toBeTruthy();
    expect(within(row).getByText(/was due/)).toBeTruthy();
  });

  it('shows a late loop as Held while the line is paused', () => {
    state.paused = true;
    state.loops = [loop({ every: '30s', last_run_at: at(NOW - 3_600_000) })];
    renderAt('/loops');
    const row = bodyRows()[0];
    expect(within(row).getByText('Held')).toBeTruthy();
    expect(within(bodyRows()[0]).queryByText('Late')).toBeNull();
  });

  it('shows an off loop as Off', () => {
    state.loops = [loop({ enabled: false })];
    renderAt('/loops');
    expect(within(bodyRows()[0]).getByText('Off')).toBeTruthy();
  });

  it('shows every loop when the URL holds a state that is not a filter', () => {
    state.loops = [loop({ name: 'a_loop' }), loop({ name: 'b_loop', last_error: 'x' })];
    renderAt('/loops?state=bogus');
    expect(bodyRows()).toHaveLength(2);
    expect(screen.getByRole('button', { name: /All/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a count on each chip, and Failing filters to the failing loops and writes the URL', () => {
    state.loops = [loop({ name: 'a_loop' }), loop({ name: 'b_loop', last_error: 'x' })];
    renderAt('/loops');
    expect(screen.getByRole('button', { name: /All/ }).textContent).toBe('All 2');
    expect(screen.getByRole('button', { name: /Failing/ }).textContent).toBe('Failing 1');
    fireEvent.click(screen.getByRole('button', { name: /Failing/ }));
    expect(screen.getByTestId('where').textContent).toBe('?state=failed');
    expect(bodyRows()).toHaveLength(1);
    expect(bodyRows()[0].textContent).toContain('B Loop');
  });

  it('shows the filtered-empty text, and its button shows all loops again', () => {
    state.loops = [loop({ name: 'a_loop' })];
    renderAt('/loops?state=late');
    expect(screen.getByText(/No late loops\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all loops' }));
    expect(bodyRows()).toHaveLength(1);
  });

  it('gives a viewer no Run now button and says only operators can run', () => {
    state.loops = [loop({})];
    renderAt('/loops');
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    expect(screen.getByText('Only an operator or an owner can run a loop by hand.')).toBeTruthy();
  });

  it('runs a loop for an operator', () => {
    state.operator = true;
    state.loops = [loop({})];
    renderAt('/loops');
    fireEvent.click(screen.getByRole('button', { name: 'Run Issue Intake for onett' }));
    expect(run.mutate).toHaveBeenCalledWith({ name: 'issue_intake', project: 'onett' });
  });

  it('says all loops ran on time when every running loop is OK', () => {
    state.loops = [loop({ name: 'a_loop' }), loop({ name: 'b_loop' })];
    renderAt('/loops');
    expect(screen.getByText('All 2 loops ran on time')).toBeTruthy();
  });

  it('says one loop is failing when one has an error', () => {
    state.loops = [loop({ name: 'a_loop' }), loop({ name: 'b_loop', last_error: 'x' })];
    renderAt('/loops');
    expect(screen.getByText('1 loop is failing')).toBeTruthy();
  });
});
