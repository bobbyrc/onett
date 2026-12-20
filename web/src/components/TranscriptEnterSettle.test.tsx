// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../lib/transcript';
import { Transcript } from './Transcript';

afterEach(cleanup);

const TIME = '2026-11-05T15:04:00Z';
const text = (id: string, over: Partial<Entry> = {}): Entry => ({ id, kind: 'text', text: id, time: TIME, ...over }) as Entry;
const tool = (id: string): Entry =>
  ({ id, kind: 'tool', time: TIME, runId: 'r1', tool: { name: 'Bash', arg: id }, input: 'Bash: {}', result: 'ok' }) as Entry;
const props = (entries: Entry[], liveRunId?: string) => ({
  view: 'conversation' as const,
  agentLabel: 'Orchestrator',
  entries,
  liveRunId,
});

describe('transcript row entrance settles', () => {
  it('keeps a lone tool row in place when a second call joins it', () => {
    const a = tool('toolA');
    const { container, rerender } = render(<Transcript {...props([a])} />);
    const row = container.querySelector('.tr-ai-tool');
    rerender(<Transcript {...props([a, tool('toolB')])} />);
    expect(container.querySelector('.tr-ai-tool')).toBe(row);
    expect(container.querySelector('.tr-ai-tool.fx-enter')).toBeNull();
  });

  it('does not animate rows that arrive before the thread has settled', () => {
    const a = text('a');
    const b = text('b');
    const c = text('c');
    const { container, rerender } = render(<Transcript {...props([a])} settled={false} />);
    rerender(<Transcript {...props([a, b])} settled={false} />);
    expect(container.querySelector('.fx-enter')).toBeNull();
    rerender(<Transcript {...props([a, b])} settled />);
    expect(container.querySelector('.fx-enter')).toBeNull();
    rerender(<Transcript {...props([a, b, c])} settled />);
    const entering = container.querySelectorAll('.fx-enter');
    expect(entering).toHaveLength(1);
    expect(entering[0].textContent).toContain('c');
  });
});
