// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const connection = vi.hoisted(() => ({ status: 'reconnecting' as 'live' | 'reconnecting', stale: false }));

vi.mock('../auth', () => ({ useCan: () => false }));
vi.mock('../queries', () => ({ useStats: () => ({ data: { approvals_pending: 0, tasks_by_status: { blocked: 0 } } }) }));
vi.mock('../lib/pageTitle', () => ({ useRouteTitle: () => {} }));
vi.mock('../events', () => ({
  eventStream: { routeSettled: vi.fn() },
  useLiveStatus: () => connection.status,
  useStaleStatus: () => connection.stale,
}));
vi.mock('./AccountPanel', () => ({ AccountPanel: () => null }));
vi.mock('./BrandMark', () => ({ BrandMark: () => null }));
vi.mock('./LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('./PauseSwitch', () => ({ PauseSwitch: () => null }));
vi.mock('./RailLamps', () => ({ RailLamps: () => null }));

import { Shell } from './Shell';

afterEach(() => {
  cleanup();
  connection.status = 'reconnecting';
  connection.stale = false;
});

function view() {
  return render(<MemoryRouter><Shell><p>Current view</p></Shell></MemoryRouter>);
}

describe('Shell connection announcements', () => {
  it('announces the initial outage and each loss and recovery transition once', () => {
    const { rerender } = view();
    const status = screen.getByRole('status');
    const region = status;
    expect(status).toHaveTextContent('Connection interrupted. Updates may be out of date.');

    connection.status = 'live';
    rerender(<MemoryRouter><Shell><p>Current view</p></Shell></MemoryRouter>);
    expect(screen.getByRole('status')).toBe(region);
    expect(status).toHaveTextContent('Connection restored.');
    rerender(<MemoryRouter><Shell><p>Current view</p></Shell></MemoryRouter>);
    expect(status).toHaveTextContent('Connection restored.');

    connection.status = 'reconnecting';
    rerender(<MemoryRouter><Shell><p>Current view</p></Shell></MemoryRouter>);
    expect(screen.getByRole('status')).toBe(region);
    expect(status).toHaveTextContent('Connection interrupted. Updates may be out of date.');
    connection.status = 'live';
    rerender(<MemoryRouter><Shell><p>Current view</p></Shell></MemoryRouter>);
    expect(screen.getByRole('status')).toBe(region);
    expect(status).toHaveTextContent('Connection restored.');
  });
});
