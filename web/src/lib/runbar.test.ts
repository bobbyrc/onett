import { describe, expect, it } from 'vitest';
import { axisMinutes, axisTicks, hasOutput, outputState, runBar } from './runbar';
import type { Run } from '../types';

const MIN = 60_000;

describe('axisMinutes', () => {
  it('picks the smallest axis that fits the longest run', () => {
    expect(axisMinutes(0)).toBe(20);
    expect(axisMinutes(9 * MIN)).toBe(20);
    expect(axisMinutes(25 * MIN)).toBe(40);
    expect(axisMinutes(45 * MIN)).toBe(60);
    expect(axisMinutes(10 * 60 * MIN)).toBe(600);
  });
});

describe('axisTicks', () => {
  it('labels five quarter marks in minutes under an hour', () => {
    expect(axisTicks(20)).toEqual(['0m', '5m', '10m', '15m', '20m']);
  });

  it('switches to hours on whole hours and mixes them otherwise', () => {
    expect(axisTicks(120)).toEqual(['0m', '30m', '1h', '1h30m', '2h']);
  });
});

describe('runBar', () => {
  const now = 100 * MIN;

  it('draws one flowing bar while output is fresh', () => {
    expect(runBar(now - 15 * MIN, now - 10_000, now, 30, 5 * MIN)).toEqual({ flow: 50, quiet: 0 });
  });

  it('splits off the quiet part once the run has been silent past the threshold', () => {
    expect(runBar(now - 15 * MIN, now - 6 * MIN, now, 30, 5 * MIN)).toEqual({ flow: 30, quiet: 20 });
  });

  it('counts a run with no output yet as quiet from its start', () => {
    expect(runBar(now - 6 * MIN, null, now, 30, 5 * MIN)).toEqual({ flow: 0, quiet: 20 });
  });

  it('never draws past the axis', () => {
    const bar = runBar(now - 90 * MIN, now, now, 30, 5 * MIN);
    expect(bar.flow + bar.quiet).toBe(100);
  });
});

describe('outputState', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();
  const run = (started: number, last?: number) => ({ started_at: at(started), last_output_at: last === undefined ? undefined : at(last) }) as Run;

  it('is not quiet while output is fresh', () => {
    expect(outputState(run(41 * MIN, 3 * MIN), now)).toEqual({ quietMs: 3 * MIN, quiet: false });
  });
  it('is not quiet at exactly 5 minutes', () => {
    expect(outputState(run(20 * MIN, 5 * MIN), now).quiet).toBe(false);
  });
  it('is quiet past 5 minutes', () => {
    expect(outputState(run(20 * MIN, 5 * MIN + 1000), now)).toEqual({ quietMs: 5 * MIN + 1000, quiet: true });
  });
  it('counts from started_at before the first output', () => {
    expect(outputState(run(2 * MIN), now)).toEqual({ quietMs: 2 * MIN, quiet: false });
    expect(outputState(run(9 * MIN), now)).toEqual({ quietMs: 9 * MIN, quiet: true });
  });
  it('treats the seeded started_at last_output_at as no output yet', () => {
    expect(outputState(run(2 * MIN, 2 * MIN), now)).toEqual({ quietMs: 2 * MIN, quiet: false });
    expect(outputState(run(11 * MIN, 11 * MIN), now)).toEqual({ quietMs: 11 * MIN, quiet: true });
    expect(hasOutput(run(11 * MIN, 11 * MIN))).toBe(false);
  });
});
