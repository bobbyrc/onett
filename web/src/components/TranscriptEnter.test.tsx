// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../lib/transcript';
import { Transcript } from './Transcript';

afterEach(cleanup);

const TIME = '2026-11-05T15:04:00Z';
const text = (id: string, over: Partial<Entry> = {}): Entry => ({ id, kind: 'text', text: id, time: TIME, ...over }) as Entry;
const props = (entries: Entry[], liveRunId?: string) => ({
  view: 'conversation' as const,
  agentLabel: 'Orchestrator',
  entries,
  liveRunId,
});

describe('transcript row entrance', () => {
  it('gives no row an entrance animation when the thread first paints', () => {
    const { container } = render(<Transcript {...props([text('a'), text('b')])} />);
    expect(container.querySelector('.fx-enter')).toBeNull();
  });

  it('animates only the row that arrives after the first paint', () => {
    const first = [text('a'), text('b')];
    const { container, rerender } = render(<Transcript {...props(first)} />);
    rerender(<Transcript {...props([...first, text('c')])} />);
    const entering = container.querySelectorAll('.fx-enter');
    expect(entering).toHaveLength(1);
    expect(entering[0].textContent).toContain('c');
  });

  it('marks the last text row as live only while its run is the live run', () => {
    const entry = text('a', { runId: 'run1' });
    const { container, rerender } = render(<Transcript {...props([entry], 'run1')} />);
    expect(container.querySelector('.tr-live')).not.toBeNull();
    rerender(<Transcript {...props([entry])} />);
    expect(container.querySelector('.tr-live')).toBeNull();
  });

  it('marks a prompt as a sheet and a plain owner message as not one', () => {
    const { container } = render(
      <Transcript
        {...props([
          { id: 'p', kind: 'prompt', text: 'do it', label: 'Prompt', time: TIME },
          { id: 'u', kind: 'owner', text: 'hi', time: TIME },
        ] as Entry[])}
      />,
    );
    expect(container.querySelector('.tr-you.tr-sheet')).not.toBeNull();
    const owner = container.querySelector('.tr-row-you .tr-you:not(.tr-sheet)');
    expect(owner).not.toBeNull();
    expect(owner?.textContent).toContain('hi');
  });
});
