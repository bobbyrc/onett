// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const role = { operate: true };
const mutate = vi.fn();
let paused = true;
let statsState: { data?: { active_runs: number; tasks_by_status: { queued: number }; cost_today_usd: number }; isError?: boolean; isPending?: boolean } = {};

vi.mock('../auth', () => ({ useCan: () => role.operate }));
vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useControl: () => ({
    data: { paused, pause: paused ? { reason: 'owner', by: 'bcraig', since: new Date(2026, 0, 1, 9, 14).toISOString() } : null },
  }),
  useProjects: () => ({ data: [{ name: 'app' }], isSuccess: true }),
  useStats: () => statsState,
  useTogglePause: () => ({ mutate, isPending: false, error: null }),
}));

import { LineWindow } from './AndonBoard';

afterEach(() => {
  cleanup();
  mutate.mockReset();
  role.operate = true;
  paused = true;
  statsState = {};
});

describe('LineWindow when paused', () => {
  it('says who paused it and offers Resume to an operator', () => {
    render(<MemoryRouter><LineWindow /></MemoryRouter>);
    expect(screen.getByText('Line paused')).toBeTruthy();
    expect(screen.getByText('Paused by bcraig since 09:14.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(mutate).toHaveBeenCalledWith(false);
  });

  it('shows a viewer the pause but no button', () => {
    role.operate = false;
    render(<MemoryRouter><LineWindow /></MemoryRouter>);
    expect(screen.getByText('Paused by bcraig since 09:14.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows no pause line or button while running', () => {
    paused = false;
    render(<MemoryRouter><LineWindow /></MemoryRouter>);
    expect(screen.getByText('Line accepting work')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('links a positive count to Runs with Active selected', () => {
    statsState = { data: { active_runs: 2, tasks_by_status: { queued: 0 }, cost_today_usd: 0 } };
    render(<MemoryRouter><LineWindow /></MemoryRouter>);
    expect(screen.getByRole('link', { name: '2 active runs' }).getAttribute('href')).toBe('/runs?status=starting%2Crunning');
  });

  it('distinguishes pending and unavailable activity reads', () => {
    statsState = { isPending: true };
    const { rerender } = render(<MemoryRouter><LineWindow /></MemoryRouter>);
    expect(screen.getByText('Checking active runs…')).toBeTruthy();
    statsState = { isError: true };
    rerender(<MemoryRouter><LineWindow /></MemoryRouter>);
    expect(screen.getByText('Active runs unavailable')).toBeTruthy();
  });
});
