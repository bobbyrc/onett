// @vitest-environment jsdom
// A tool lamp marks settled only when a call that was running stops; a call finished on arrival does not.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolEntry } from './toolRuns';

vi.mock('../events', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useLiveStatus: () => useSyncExternalStore(() => () => {}, () => 'live'),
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
};

afterEach(() => {
  cleanup();
});

describe('ToolLine settled lamp', () => {
  it('does not mark a call that was already finished when it rendered', () => {
    const { container } = render(<ToolLine entry={{ ...entry, result: 'ok' }} />);
    expect(container.querySelector('.tl-lamp-done')).not.toBeNull();
    expect(container.querySelector('.tl-lamp-settled')).toBeNull();
  });

  it('marks a live call settled once its result arrives', () => {
    const { container, rerender } = render(<ToolLine entry={entry} live />);
    expect(container.querySelector('.tl-lamp-live')).not.toBeNull();
    rerender(<ToolLine entry={{ ...entry, result: 'ok' }} live />);
    expect(container.querySelector('.tl-lamp-done.tl-lamp-settled')).not.toBeNull();
  });
});
