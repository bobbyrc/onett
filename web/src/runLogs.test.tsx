// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnettEvent, LogLine } from './types';

type Listener = (ev: OnettEvent) => void;
const listeners = new Set<Listener>();
let liveStatus: 'live' | 'reconnecting' = 'live';
let connectionGeneration = 0;
let watchReady: Promise<void> = Promise.resolve();
const readStarted = vi.fn(() => null);
const readSettled = vi.fn();

vi.mock('./events', () => ({
  eventStream: { runLogReadStarted: (...args: unknown[]) => readStarted(...args as []), runLogReadSettled: (...args: unknown[]) => readSettled(...args as []), runLogViewChanged: () => {} },
  subscribe: (l: Listener) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  watch: () => ({ ready: watchReady, release: () => {} }),
  useLiveStatus: () => liveStatus,
  useLiveConnectionGeneration: () => connectionGeneration,
}));
vi.mock('./api', () => ({ getRunLogs: vi.fn(async () => []) }));

import { getRunLogs } from './api';
import { fetchAllLogs, useRunLogLines } from './runLogs';

let frames: FrameRequestCallback[] = [];
const fireFrame = () => {
  const pending = frames;
  frames = [];
  act(() => pending.forEach((cb) => cb(0)));
};

const line = (seq: number, run_id = 'r1'): LogLine => ({ seq, run_id, time: '', kind: 'text', text: `l${seq}` });
const emit = (lines: LogLine[]) =>
  act(() => listeners.forEach((l) => l({ id: 0, time: '', type: 'run.log', message: '', data: lines })));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  readStarted.mockClear();
  readSettled.mockClear();
  frames = [];
  liveStatus = 'live';
  connectionGeneration = 0;
  watchReady = Promise.resolve();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  listeners.clear();
});

async function mount(runId = 'r1', active = true) {
  let renders = 0;
  const hook = renderHook(
    (p: { runId: string; active: boolean }) => {
      renders++;
      return useRunLogLines(p.runId, p.active);
    },
    { initialProps: { runId, active } },
  );
  await act(async () => {}); // initial load settles
  return { hook, renders: () => renders, reset: () => (renders = 0) };
}

describe('useRunLogLines batching', () => {
  it('recovers when the initial stored-log read fails before subscription acknowledgement', async () => {
    liveStatus = 'reconnecting';
    let acknowledge!: () => void;
    watchReady = new Promise<void>((resolve) => { acknowledge = resolve; });
    vi.mocked(getRunLogs)
      .mockRejectedValueOnce(new Error('temporary initial read failure'))
      .mockResolvedValueOnce([line(1)]);
    const hook = renderHook(() => useRunLogLines('r1', true));
    await act(async () => {});
    expect(hook.result.current.error).toBeInstanceOf(Error);

    liveStatus = 'live';
    hook.rerender();
    await act(async () => { acknowledge(); await Promise.resolve(); });
    await act(async () => {});

    expect(getRunLogs).toHaveBeenCalledTimes(2);
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1]);
    expect(hook.result.current.error).toBeUndefined();
  });

  it('keeps displayed lines while the same run switches to finished-log mode', async () => {
    vi.mocked(getRunLogs).mockResolvedValueOnce([line(1)]);
    const hook = renderHook((active: boolean) => useRunLogLines('r1', active), { initialProps: true });
    await act(async () => {});
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1]);

    let finishRead!: (lines: LogLine[]) => void;
    vi.mocked(getRunLogs).mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    hook.rerender(false);
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1]);
    await act(async () => { finishRead([line(1), line(2)]); });
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1, 2]);
  });

  it('retires a held poll when the socket generation changes without a status change', async () => {
    liveStatus = 'reconnecting';
    let poll!: () => void;
    vi.stubGlobal('setInterval', (callback: () => void) => { poll = callback; return 1; });
    vi.stubGlobal('clearInterval', () => {});
    let release!: (lines: LogLine[]) => void;
    vi.mocked(getRunLogs)
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const hook = renderHook(() => useRunLogLines('r1', true));
    await act(async () => {});
    readSettled.mockClear();
    act(() => poll());
    await act(async () => {});

    connectionGeneration += 1;
    hook.rerender();
    await act(async () => {});
    await act(async () => { release([line(1)]); await Promise.resolve(); });

    expect(hook.result.current.lines).toEqual([]);
    expect(readSettled).not.toHaveBeenCalled();
  });

  it('does not treat the previous socket acknowledgement as current during reconnect', async () => {
    liveStatus = 'reconnecting';
    vi.mocked(getRunLogs).mockResolvedValueOnce([line(1)]).mockResolvedValueOnce([line(2)]);
    const hook = renderHook(() => useRunLogLines('r1', true));
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(1);

    liveStatus = 'live';
    hook.rerender();
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(2);
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1, 2]);
  });

  it('keeps a slow poll response when the next poll interval elapses', async () => {
    liveStatus = 'reconnecting';
    let poll!: () => void;
    vi.stubGlobal('setInterval', (callback: () => void) => { poll = callback; return 1; });
    vi.stubGlobal('clearInterval', () => {});
    let release!: (lines: LogLine[]) => void;
    vi.mocked(getRunLogs).mockResolvedValueOnce([]).mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; }),
    );
    const hook = renderHook(() => useRunLogLines('r1', true));
    await act(async () => {});
    act(() => poll());
    await act(async () => {});
    act(() => poll());
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(2);

    await act(async () => release([line(1)]));
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1]);
  });

  it('retries a failed acknowledged catch-up on the current connection', async () => {
    liveStatus = 'reconnecting';
    vi.mocked(getRunLogs)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('temporary log read failure'))
      .mockResolvedValueOnce([line(1)]);
    const hook = renderHook(() => useRunLogLines('r1', true));
    await act(async () => {});

    liveStatus = 'live';
    hook.rerender();
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(2);
    expect(hook.result.current.lines).toEqual([]);

    await act(async () => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getRunLogs).toHaveBeenCalledTimes(3);
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([1]);
  });

  it('does not let a late failed catch-up replace the retry owned by the new run', async () => {
    liveStatus = 'reconnecting';
    let rejectA!: (error: Error) => void;
    vi.mocked(getRunLogs)
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectA = reject; }))
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('r2 first catch-up fails'))
      .mockResolvedValueOnce([line(1, 'r2')]);
    const hook = renderHook((runId: string) => useRunLogLines(runId, true), { initialProps: 'r1' });
    await act(async () => {});
    liveStatus = 'live';
    hook.rerender('r1');
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(2);

    hook.rerender('r2');
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { rejectA(new Error('late r1 failure')); await Promise.resolve(); });
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getRunLogs).toHaveBeenCalledTimes(5);
    expect(hook.result.current.lines.map((item) => item.run_id)).toEqual(['r2']);
  });

  it('retires a failed read on unmount without a retry or readiness settlement', async () => {
    liveStatus = 'reconnecting';
    let rejectRead!: (error: Error) => void;
    vi.mocked(getRunLogs)
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectRead = reject; }));
    const hook = renderHook(() => useRunLogLines('r1', true));
    await act(async () => {});
    liveStatus = 'live';
    hook.rerender();
    await act(async () => {});
    hook.unmount();
    readSettled.mockClear();

    await act(async () => { rejectRead(new Error('late failure')); await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(3_000); });
    expect(getRunLogs).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(readSettled).not.toHaveBeenCalled();
  });

  it('replaces the catch-up owner when a run changes from live to finished mode', async () => {
    liveStatus = 'reconnecting';
    let resolveLive!: (lines: LogLine[]) => void;
    vi.mocked(getRunLogs)
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveLive = resolve; }))
      .mockResolvedValueOnce([line(2)]);
    const hook = renderHook((active: boolean) => useRunLogLines('r1', active), { initialProps: true });
    await act(async () => {});
    liveStatus = 'live';
    hook.rerender(true);
    await act(async () => {});
    hook.rerender(false);
    await act(async () => {});
    await act(async () => { resolveLive([line(1)]); await Promise.resolve(); });
    expect(hook.result.current.lines.map((item) => item.seq)).toEqual([2]);
    expect(readSettled).not.toHaveBeenCalledWith('r1', expect.anything(), 'live');
  });

  it('ignores a late log response from the previous run after switching runs', async () => {
    let releaseA!: (lines: LogLine[]) => void;
    vi.mocked(getRunLogs)
      .mockImplementationOnce(() => new Promise((resolve) => { releaseA = resolve; }))
      .mockResolvedValueOnce([line(2, 'r2')]);

    const hook = renderHook(
      (runId: string) => useRunLogLines(runId, true),
      { initialProps: 'r1' },
    );
    await act(async () => {});
    hook.rerender('r2');
    await act(async () => {});
    expect(hook.result.current.lines.map((item) => item.run_id)).toEqual(['r2']);

    await act(async () => releaseA([line(1, 'r1')]));
    expect(hook.result.current.lines.map((item) => item.run_id)).toEqual(['r2']);
  });

  it('does not request another initial page after the mounted run changes', async () => {
    let releasePage!: (lines: LogLine[]) => void;
    const firstPage = Array.from({ length: 1_000 }, (_, index) => line(index + 1));
    vi.mocked(getRunLogs)
      .mockImplementationOnce(() => new Promise((resolve) => { releasePage = resolve; }))
      .mockResolvedValueOnce([line(1, 'r2')]);
    const hook = renderHook((runId: string) => useRunLogLines(runId, true), { initialProps: 'r1' });
    await act(async () => {});
    hook.rerender('r2');
    await act(async () => {});
    expect(getRunLogs).toHaveBeenCalledTimes(3);
    expect(vi.mocked(getRunLogs).mock.calls.map(([id]) => id)).toEqual(['r1', 'r2', 'r2']);

    await act(async () => { releasePage(firstPage); await Promise.resolve(); });
    expect(getRunLogs).toHaveBeenCalledTimes(3);
    expect(hook.result.current.lines.map((item) => item.run_id)).toEqual(['r2']);
  });

  it('reads every page before completing a log refresh', async () => {
    const first = Array.from({ length: 1_000 }, (_, index) => line(index + 1));
    vi.mocked(getRunLogs).mockResolvedValueOnce(first).mockResolvedValueOnce([line(1_001)]);

    const result = await fetchAllLogs('r1');

    expect(result).toHaveLength(1_001);
    expect(result.at(-1)?.seq).toBe(1_001);
    expect(getRunLogs).toHaveBeenNthCalledWith(1, 'r1', { after: 0, limit: 1_000 });
    expect(getRunLogs).toHaveBeenNthCalledWith(2, 'r1', { after: 1_000, limit: 1_000 });
  });

  it('applies a burst as one state commit, in order', async () => {
    const m = await mount();
    m.reset();
    for (let i = 1; i <= 50; i++) emit([line(i)]);
    expect(m.hook.result.current.lines).toHaveLength(0);
    fireFrame();
    expect(m.hook.result.current.lines.map((l) => l.seq)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(m.renders()).toBe(1);
  });

  it('drops duplicates across frames', async () => {
    const m = await mount();
    emit([line(1), line(2)]);
    fireFrame();
    emit([line(2), line(3)]);
    fireFrame();
    expect(m.hook.result.current.lines.map((l) => l.seq)).toEqual([1, 2, 3]);
  });

  it('flushes at once when the run stops being active', async () => {
    const m = await mount();
    emit([line(1)]);
    m.hook.rerender({ runId: 'r1', active: false });
    expect(m.hook.result.current.lines.map((l) => l.seq)).toEqual([1]);
  });

  it('unmount cancels the pending frame', async () => {
    const m = await mount();
    emit([line(1)]);
    m.hook.unmount();
    expect(frames).toHaveLength(0);
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
  });

  it('a run change drops queued lines of the old run', async () => {
    const m = await mount();
    emit([line(1)]);
    m.hook.rerender({ runId: 'r2', active: true });
    await act(async () => {});
    vi.advanceTimersByTime(1000);
    fireFrame();
    expect(m.hook.result.current.lines).toEqual([]);
  });

  it('flushes on the timer in a hidden tab', async () => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    const m = await mount();
    emit([line(1), line(2)]);
    act(() => void vi.advanceTimersByTime(16));
    expect(m.hook.result.current.lines.map((l) => l.seq)).toEqual([1, 2]);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });
});

describe('render count for a 500 line stream', () => {
  it('commits once per frame, not once per event', async () => {
    const m = await mount();
    m.reset();
    // 500 events in 10 bursts of 50; a frame between bursts.
    for (let burst = 0; burst < 10; burst++) {
      for (let i = 0; i < 50; i++) emit([line(burst * 50 + i + 1)]);
      fireFrame();
    }
    expect(m.hook.result.current.lines).toHaveLength(500);
    // Before batching this was 500 (one setState per event). Recorded in the PR.
    console.info(`renders for 500 events: ${m.renders()}`);
    expect(m.renders()).toBe(10);
  });
});
