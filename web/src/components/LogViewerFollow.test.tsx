// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogLine } from '../types';

let lines: LogLine[] = [];
vi.mock('../runLogs', () => ({ useRunLogLines: () => ({ lines, loading: false }) }));
import { LogViewer } from './LogViewer';

const L = (seq: number, kind: LogLine['kind'], text: string): LogLine => ({ run_id: 'r1', seq, kind, text, time: '2026-11-05T12:00:00Z' });
const HEARTBEAT = '{"type":"tool_progress","tool_use_id":"x","elapsed_time_seconds":3}';
const SCROLL_HEIGHT = 2000;
const CLIENT_HEIGHT = 400;

function stubBox(log: HTMLElement) {
  let top = 0;
  Object.defineProperty(log, 'scrollHeight', { configurable: true, value: SCROLL_HEIGHT });
  Object.defineProperty(log, 'clientHeight', { configurable: true, value: CLIENT_HEIGHT });
  Object.defineProperty(log, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => void (top = v) });
}
const scrollTo = (log: HTMLElement, top: number) => {
  log.scrollTop = top;
  fireEvent.scroll(log);
};
const frame = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

describe('LogViewer follow', () => {
  beforeEach(() => {
    lines = [L(1, 'text', 'one'), L(2, 'tool_result', 'a\nb\nc\nd'), L(3, 'text', 'three')];
  });
  afterEach(cleanup);

  async function setup() {
    const view = render(<LogViewer runId="r1" active />);
    const log = screen.getByRole('log');
    stubBox(log);
    await frame(); // let the opening pin settle
    return { view, log, follow: screen.getByRole('checkbox', { name: 'Follow' }) as HTMLInputElement };
  }
  const more = (view: { rerender: (ui: React.ReactElement) => void }) => view.rerender(<LogViewer runId="r1" active />);

  it('unticks Follow when the reader scrolls away, and counts new lines under a Jump to latest pill', async () => {
    const { view, log, follow } = await setup();
    expect(follow.checked).toBe(true);
    scrollTo(log, 100);
    expect(follow.checked).toBe(false);
    lines = [...lines, L(4, 'text', 'four'), L(5, 'text', 'five'), L(6, 'system', HEARTBEAT), L(7, 'text', 'six')];
    more(view);
    expect(log.scrollTop).toBe(100);
    expect(screen.getByRole('button', { name: /Jump to latest/ }).textContent).toContain('3 new');
  });

  it('jumps to the end and follows again when the pill is clicked', async () => {
    const { view, log, follow } = await setup();
    scrollTo(log, 100);
    lines = [...lines, L(4, 'text', 'four')];
    more(view);
    fireEvent.click(screen.getByRole('button', { name: /Jump to latest/ }));
    expect(log.scrollTop).toBe(SCROLL_HEIGHT);
    expect(follow.checked).toBe(true);
    expect(screen.queryByRole('button', { name: /Jump to latest/ })).toBeNull();
  });

  it('unticks Follow when a row is expanded', async () => {
    const { follow } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'show more' }));
    expect(follow.checked).toBe(false);
  });

  it('follows again, with no pill, when the reader scrolls back to the end', async () => {
    const { log, follow } = await setup();
    scrollTo(log, 100);
    expect(screen.getByRole('button', { name: /Jump to latest/ })).toBeTruthy();
    scrollTo(log, SCROLL_HEIGHT - CLIENT_HEIGHT - 10);
    expect(follow.checked).toBe(true);
    expect(screen.queryByRole('button', { name: /Jump to latest/ })).toBeNull();
  });

  it('shows only "Jump to latest" when nothing new arrived, and the box can take keyboard focus', async () => {
    const { log } = await setup();
    scrollTo(log, 100);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
    expect(log.getAttribute('tabindex')).toBe('0');
  });

  it('ticking Follow jumps to the end', async () => {
    const { log, follow } = await setup();
    scrollTo(log, 100);
    fireEvent.click(follow);
    expect(follow.checked).toBe(true);
    expect(log.scrollTop).toBe(SCROLL_HEIGHT);
  });
});
