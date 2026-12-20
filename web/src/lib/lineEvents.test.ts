import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineToken } from './line';
import { LineEvents, MOVE_MS, SAY_MS } from './lineEvents';

const token = (patch: Partial<LineToken> = {}): LineToken => ({
  id: 't1', title: 'Fix it', project: 'alpha', stage: 'run', state: 'moving', tone: 'info', words: 'Agent running', since: '2026-01-01T00:00:00Z', ...patch,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('LineEvents', () => {
  it('stays silent on the first update', () => {
    const events = new LineEvents();
    events.update([token()]);
    expect(events.getState().captions).toEqual({});
    expect(events.getState().bumps).toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says a stage change, moves the token, bumps both counts, then clears them', () => {
    const events = new LineEvents();
    const listener = vi.fn();
    events.subscribe(listener);
    events.update([token()]);
    events.update([token({ stage: 'pr' })]);
    const state = events.getState();
    expect(state.captions.pr?.text).toBe('PR opened');
    expect(state.moving.has('t1')).toBe(true);
    expect(Object.keys(state.bumps).sort()).toEqual(['pr', 'run']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(events.getState()).toBe(state);

    vi.advanceTimersByTime(MOVE_MS);
    expect(events.getState().moving.size).toBe(0);
    expect(events.getState().bumps).toEqual({});
    expect(events.getState().captions.pr).toBeDefined();
    vi.advanceTimersByTime(SAY_MS);
    expect(events.getState().captions).toEqual({});
  });

  it('a newer caption for the same stage replaces the older one and its timer', () => {
    const events = new LineEvents();
    events.update([token({ state: 'moving', stage: 'ci' })]);
    events.update([token({ state: 'blocked', stage: 'ci', tone: 'danger' })]);
    const first = events.getState().captions.ci;
    vi.advanceTimersByTime(SAY_MS - 100);
    events.update([token({ state: 'moving', stage: 'ci' })]);
    const second = events.getState().captions.ci;
    expect(second?.text).toBe('Retrying');
    expect(second?.n).not.toBe(first?.n);
    vi.advanceTimersByTime(200);
    expect(events.getState().captions.ci).toBeDefined();
  });

  it('a token that reappears as done after one missing update fires Shipped and a burst', () => {
    const events = new LineEvents();
    events.update([token({ stage: 'health' })]);
    events.update([]);
    events.update([token({ stage: 'done', state: 'done', tone: 'ok' })]);
    const state = events.getState();
    expect(state.captions.done?.text).toBe('Shipped');
    expect(state.burst).toBe(1);
    expect(state.shipped.has('t1')).toBe(true);
    vi.advanceTimersByTime(SAY_MS);
    expect(events.getState().shipped.size).toBe(0);
  });

  it('raises opening when an approval lets a task through the gate', () => {
    const events = new LineEvents();
    events.update([token({ stage: 'merge', state: 'waiting', tone: 'accent' })]);
    events.update([token({ stage: 'deploy', state: 'moving' })]);
    expect(events.getState().captions.merge?.text).toBe('Approved');
    expect(events.getState().opening).toBe(1);
  });

  it('forgets a token unseen for a minute', () => {
    let now = 0;
    const events = new LineEvents(() => now);
    events.update([token()]);
    now = 61_000;
    events.update([]);
    now = 62_000;
    events.update([token({ stage: 'pr' })]);
    // Forgotten, so it is a new token: it bumps its stage but does not travel.
    expect(events.getState().bumps.pr).toBeDefined();
    expect(events.getState().moving.size).toBe(0);
  });

  it('dispose leaves no timers', () => {
    const events = new LineEvents();
    events.update([token()]);
    events.update([token({ stage: 'pr' })]);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    events.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
