// Tests for the loop state rules: the words, the lateness grace, what is held by a pause, and the next-run text.
import { describe, expect, it } from 'vitest';
import type { LoopView } from '../types';
import { goDurationMs, heldByPause, loopDue, loopNext, loopState, lateGraceMs, loopVerdict, sortLoops, type LoopKind } from './loopState';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const at = (ms: number) => new Date(ms).toISOString();

function loop(over: Partial<LoopView> = {}): LoopView {
  return { name: 'issue_intake', project: 'onett', enabled: true, every: '30s', last_run_at: at(NOW - 10_000), ...over };
}

describe('goDurationMs', () => {
  it.each([
    ['30s', 30_000],
    ['5m', 300_000],
    ['1h30m', 5_400_000],
    ['1m0s', 60_000],
    ['1.5s', 1_500],
    ['500ms', 500],
  ])('reads %s as %d ms', (s, ms) => {
    expect(goDurationMs(s)).toBe(ms);
  });

  it('is null for empty, zero, and anything that is not a Go duration', () => {
    expect(goDurationMs('')).toBeNull();
    expect(goDurationMs('0s')).toBeNull();
    expect(goDurationMs('soon')).toBeNull();
    expect(goDurationMs('5 minutes')).toBeNull();
  });
});

describe('loopState', () => {
  it('reads an off loop as Off, even when its last run failed', () => {
    expect(loopState(loop({ enabled: false, last_error: 'boom' }), NOW, false)).toEqual({ kind: 'off', word: 'Off', tone: 'muted' });
  });

  it('reads a loop with an error as Failed', () => {
    expect(loopState(loop({ last_error: 'boom' }), NOW, false)).toEqual({ kind: 'failed', word: 'Failed', tone: 'danger' });
  });

  it('reads a loop that never ran as Not run yet, or Held when paused', () => {
    expect(loopState(loop({ last_run_at: '' }), NOW, false).word).toBe('Not run yet');
    expect(loopState(loop({ last_run_at: '' }), NOW, true).word).toBe('Held');
  });

  it('reads a 30s loop as late just past its grace, and OK just inside it', () => {
    const grace = lateGraceMs(30_000); // 120s, the two-minute floor
    const last = NOW - 30_000;
    expect(loopState(loop({ last_run_at: at(last) }), last + 30_000 + grace - 1, false).word).toBe('OK');
    expect(loopState(loop({ last_run_at: at(last) }), last + 30_000 + grace + 1, false)).toEqual({ kind: 'late', word: 'Late', tone: 'warn' });
  });

  it('reads a 1h loop as late just past its grace, and OK just inside it', () => {
    const every = 3_600_000;
    const grace = lateGraceMs(every); // capped at 30 minutes
    expect(grace).toBe(30 * 60_000);
    const l = loop({ every: '1h', last_run_at: at(NOW - every) });
    const end = NOW - every + every;
    expect(loopState(l, end + grace - 1, false).word).toBe('OK');
    expect(loopState(l, end + grace + 1, false).word).toBe('Late');
  });

  it('reads a late loop as Held, not Late, while the line is paused', () => {
    const l = loop({ every: '30s', last_run_at: at(NOW - 3_600_000) });
    expect(loopState(l, NOW, true)).toEqual({ kind: 'held', word: 'Held', tone: 'muted' });
  });

  it('reads a loop with no parsable interval as OK once it has run', () => {
    expect(loopState(loop({ every: 'often' }), NOW, false).word).toBe('OK');
  });

  it('does not hold deploy_watch while paused', () => {
    expect(heldByPause(loop({ name: 'deploy_watch' }), true, [])).toBe(false);
    expect(heldByPause(loop(), true, [])).toBe(true);
    expect(heldByPause(loop(), false, ['other'])).toBe(false);
    expect(heldByPause(loop(), false, ['onett'])).toBe(true);
  });
});

describe('loopDue', () => {
  it('uses next_run_at when the loop reports one', () => {
    const next = NOW + 5 * 60_000;
    expect(loopDue(loop({ next_run_at: at(next) }))?.getTime()).toBe(next);
  });

  it('falls back to last run plus interval, and is null when off or never run', () => {
    expect(loopDue(loop({ every: '1m' }))?.getTime()).toBe(Date.parse(loop().last_run_at) + 60_000);
    expect(loopDue(loop({ enabled: false }))).toBeNull();
    expect(loopDue(loop({ last_run_at: '' }))).toBeNull();
  });
});

describe('sortLoops', () => {
  it('puts failed first, then late, never, held, ok, off, then by name and project', () => {
    const kinds: Record<string, LoopKind> = { a: 'ok', b: 'failed', c: 'off', d: 'late', e: 'held', f: 'never' };
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => loop({ name, project: 'p' }));
    const sorted = sortLoops(rows, (l) => kinds[l.name]);
    expect(sorted.map((l) => l.name)).toEqual(['b', 'd', 'f', 'e', 'a', 'c']);
    expect(sorted).not.toBe(rows);
  });
});

describe('loopNext', () => {
  it('says — for off and when the pause ends for held', () => {
    expect(loopNext(loop({ enabled: false }), loopState(loop({ enabled: false }), NOW, false), NOW)).toEqual({ text: '—', late: false, fill: null });
    const held = loopState(loop({ last_run_at: '' }), NOW, true);
    expect(loopNext(loop({ last_run_at: '' }), held, NOW)).toEqual({ text: 'when the pause ends', late: false, fill: null });
  });

  it('says the first run window for a never-run loop', () => {
    const l = loop({ last_run_at: '', every: '5m' });
    expect(loopNext(l, loopState(l, NOW, false), NOW).text).toBe('first run within 5m');
  });

  it('says was due for a late loop, marked late', () => {
    const l = loop({ every: '1m', last_run_at: at(NOW - 20 * 60_000) });
    const n = loopNext(l, loopState(l, NOW, false), NOW);
    expect(n.text).toBe('was due 19m ago');
    expect(n.late).toBe(true);
  });

  it('says due now when the run is within five seconds', () => {
    const l = loop({ every: '5m', last_run_at: at(NOW - 300_000 + 2_000) });
    expect(loopNext(l, loopState(l, NOW, false), NOW).text).toBe('due now');
  });

  it('says a countdown otherwise', () => {
    const l = loop({ every: '5m', last_run_at: at(NOW - 60_000) });
    expect(loopNext(l, loopState(l, NOW, false), NOW).text).toBe('in 4m 00s');
  });

  it('draws no bar under two minutes, and clamps it to one', () => {
    const short = loop({ every: '30s', last_run_at: at(NOW - 10_000) });
    expect(loopNext(short, loopState(short, NOW, false), NOW).fill).toBeNull();
    const over = loop({ every: '2m', last_run_at: at(NOW - 600_000) });
    expect(loopNext(over, loopState(over, NOW, false), NOW).fill).toBe(1);
    const half = loop({ every: '2m', last_run_at: at(NOW - 60_000) });
    expect(loopNext(half, loopState(half, NOW, false), NOW).fill).toBe(0.5);
  });
});

describe('loopVerdict', () => {
  it('says all loops ran on time when every running loop is OK', () => {
    expect(loopVerdict(['ok', 'ok', 'off'], false)).toEqual({ tone: 'ok', main: 'All 2 loops ran on time', rest: '1 off' });
  });

  it('is not green when no loop has run, and says one loop in the singular', () => {
    expect(loopVerdict(['never', 'never'], false)).toEqual({ tone: 'muted', main: 'No loop has run yet', rest: '2 not run yet' });
    expect(loopVerdict(['ok'], false).main).toBe('The 1 loop ran on time');
  });

  it('counts the loops that ran on time when some have not', () => {
    expect(loopVerdict(['ok', 'never'], false)).toEqual({ tone: 'ok', main: '1 of 2 loops ran on time', rest: '1 not run yet' });
  });

  it('names one failing loop, with the on-time count and the late count in the rest', () => {
    expect(loopVerdict(['failed', 'late', 'ok'], false)).toEqual({
      tone: 'danger',
      main: '1 loop is failing',
      rest: '1 late · 1 of 3 on time',
    });
  });

  it('says several failing loops in the plural', () => {
    expect(loopVerdict(['failed', 'failed', 'ok'], false).main).toBe('2 loops are failing');
  });

  it('says one late loop in the singular, with the on-time count', () => {
    expect(loopVerdict(['late', 'ok', 'ok'], false)).toEqual({ tone: 'warn', main: '1 loop is late', rest: '2 of 3 on time' });
  });

  it('says the line is paused, and counts the loops held by the pause', () => {
    expect(loopVerdict(['held', 'held', 'ok'], true)).toEqual({ tone: 'muted', main: 'The line is paused', rest: '2 held by the pause' });
  });

  it('says every loop is off when nothing is on and nothing failed or is late', () => {
    expect(loopVerdict(['off', 'off'], false)).toEqual({ tone: 'muted', main: 'Every loop is off' });
    expect(loopVerdict(['off'], true)).toEqual({ tone: 'muted', main: 'Every loop is off' });
  });

  it('keeps the paused sentence when a loop is on and the line is paused', () => {
    expect(loopVerdict(['ok', 'off'], true).main).toBe('The line is paused');
  });

  it('has no rest when nothing needs a count', () => {
    expect(loopVerdict(['ok'], false).rest).toBeUndefined();
  });
});
