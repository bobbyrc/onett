// @vitest-environment jsdom
// The log's state in words and the tail for an active run, and which lines count as new.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogLine } from '../types';

let lines: LogLine[] = [];
vi.mock('../runLogs', () => ({ useRunLogLines: () => ({ lines, loading: false }) }));
import { LogViewer } from './LogViewer';

const L = (seq: number, kind: LogLine['kind'], text: string): LogLine => ({ run_id: 'r1', seq, kind, text, time: '2026-11-05T12:00:00Z' });

describe('LogViewer live state', () => {
  afterEach(() => {
    cleanup();
    lines = [];
  });

  it('an active log says Live and shows the tail', () => {
    lines = [L(1, 'text', 'one')];
    render(<LogViewer runId="r1" active />);
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText(/waiting for the next line/)).toBeTruthy();
  });

  it('an ended log says Ended and has no tail', () => {
    lines = [L(1, 'text', 'one')];
    render(<LogViewer runId="r1" active={false} />);
    expect(screen.getByText('Ended')).toBeTruthy();
    expect(screen.queryByText(/waiting for the next line/)).toBeNull();
  });

  it('only a line that arrives after the first load is marked new', () => {
    lines = [L(1, 'text', 'one'), L(2, 'text', 'two')];
    const view = render(<LogViewer runId="r1" active />);
    lines = [...lines, L(3, 'text', 'three')];
    view.rerender(<LogViewer runId="r1" active />);
    expect(document.querySelector('[data-seq="1"]')?.classList.contains('is-new')).toBe(false);
    expect(document.querySelector('[data-seq="2"]')?.classList.contains('is-new')).toBe(false);
    expect(document.querySelector('[data-seq="3"]')?.classList.contains('is-new')).toBe(true);
  });
});
