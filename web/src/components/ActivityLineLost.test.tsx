// @vitest-environment jsdom
// The activity line stops ticking Working once the event stream has been down for 5 seconds.
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Run } from '../types';

const live = vi.hoisted(() => ({ status: 'live' as 'live' | 'reconnecting', listeners: new Set<() => void>() }));
vi.mock('../events', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useLiveStatus: () =>
      useSyncExternalStore(
        (l) => {
          live.listeners.add(l);
          return () => live.listeners.delete(l);
        },
        () => live.status,
      ),
  };
});

import { ActivityLine } from './ActivityLine';

const T0 = Date.parse('2026-01-01T12:00:00Z');
const run = { id: 'run1', started_at: new Date(T0).toISOString(), last_output_at: new Date(T0 + 70_000).toISOString(), status: 'running' } as Run;

function setStatus(next: 'live' | 'reconnecting') {
  act(() => {
    live.status = next;
    live.listeners.forEach((l) => l());
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0 + 72_000);
  live.status = 'live';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const text = () => screen.getByRole('status').textContent ?? '';
const draw = () =>
  render(
    <MemoryRouter>
      <ActivityLine run={run} working label="Orchestrator" />
    </MemoryRouter>,
  );

describe('ActivityLine lost contact', () => {
  it('says so only after 5 seconds without the stream, and returns to Working when it is live', () => {
    draw();
    setStatus('reconnecting');
    act(() => void vi.advanceTimersByTime(4_000));
    expect(text()).toContain('Working');
    act(() => void vi.advanceTimersByTime(1_500));
    expect(text()).toBe('Lost contact with onett. Reconnecting…');
    expect(screen.queryByRole('link')).toBeNull();
    setStatus('live');
    expect(text()).toContain('Working');
    expect(screen.getByRole('link', { name: 'view run' })).toBeTruthy();
  });

  it('does not flicker on a reconnect inside the grace period', () => {
    draw();
    setStatus('reconnecting');
    act(() => void vi.advanceTimersByTime(3_000));
    setStatus('live');
    act(() => void vi.advanceTimersByTime(10_000));
    expect(text()).toContain('Working');
  });
});
