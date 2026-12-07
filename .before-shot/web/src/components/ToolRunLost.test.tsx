// @vitest-environment jsdom
// A running tool row drops its elapsed time and stops blinking once contact with onett is lost.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolEntry } from './toolRuns';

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

import { ToolLine } from './ToolRun';

const entry: ToolEntry = {
  id: 't1',
  kind: 'tool',
  time: '',
  runId: 'r1',
  tool: { name: 'Bash', arg: 'sleep 60' },
  input: 'Bash: {}',
  elapsedSeconds: 47,
};

function setStatus(next: 'live' | 'reconnecting') {
  act(() => {
    live.status = next;
    live.listeners.forEach((l) => l());
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  live.status = 'live';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ToolLine lost contact', () => {
  it('hides the elapsed time and the blinking lamp after 5 seconds without the stream, and restores them when live', () => {
    const { container } = render(<ToolLine entry={entry} live />);
    expect(screen.getByRole('button').textContent).toContain('47s');
    expect(container.querySelector('.tl-lamp-live')).not.toBeNull();
    setStatus('reconnecting');
    act(() => void vi.advanceTimersByTime(5_500));
    expect(screen.getByRole('button').textContent).not.toContain('47s');
    expect(container.querySelector('.tl-lamp-live')).toBeNull();
    setStatus('live');
    expect(screen.getByRole('button').textContent).toContain('47s');
    expect(container.querySelector('.tl-lamp-live')).not.toBeNull();
  });
});
