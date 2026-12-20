// What a loop is doing now, in one word and one tone, and when it runs next. Pure, so the rules are tested apart from the page.
import type { LoopView } from '../types';
import type { Tone } from './status';
import { formatGoDuration } from './format';
import { loopLabel } from './loopLabel';
import { formatRelative, parseTime } from './time';

export type LoopKind = 'failed' | 'late' | 'never' | 'held' | 'ok' | 'off';
export interface LoopState {
  kind: LoopKind;
  word: string;
  tone: Tone;
}

const GO_DURATION = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/;

/** A Go duration ("30s", "5m", "1h30m", "1m0s", "1.5s", "500ms") in milliseconds; null when it is not one or is zero. */
export function goDurationMs(s: string): number | null {
  const match = GO_DURATION.exec(s);
  if (!match || s === '') return null;
  const [, hours, minutes, seconds, millis] = match;
  const total =
    Number(hours ?? 0) * 3_600_000 + Number(minutes ?? 0) * 60_000 + Number(seconds ?? 0) * 1_000 + Number(millis ?? 0);
  return total > 0 ? total : null;
}

// These keep running while the line is paused: mirrors loopRunsWhenPaused in internal/engine/loops.go.
const RUNS_WHEN_PAUSED = new Set(['deploy_watch', 'prod_watch', 'triggers']);

/** Whether a pause is keeping this loop from running. */
export function heldByPause(loop: LoopView, linePaused: boolean, pausedProjects: readonly string[]): boolean {
  return (linePaused || pausedProjects.includes(loop.project)) && !RUNS_WHEN_PAUSED.has(loop.name);
}

/**
 * How long after its due time a loop may be before it counts as late: its own interval, at least 2
 * minutes, at most 30. A run records its time when it ends, so a slow run must not read as late.
 */
export function lateGraceMs(everyMs: number): number {
  return Math.min(30 * 60_000, Math.max(2 * 60_000, everyMs));
}

/** When the loop should run next: next_run_at when the loop reports one, else last run plus interval; null when off, never run, or the interval does not parse. */
export function loopDue(loop: LoopView): Date | null {
  if (!loop.enabled) return null;
  const next = parseTime(loop.next_run_at);
  if (next) return next;
  const last = parseTime(loop.last_run_at);
  const every = goDurationMs(loop.every);
  if (!last || every === null) return null;
  return new Date(last.getTime() + every);
}

export function loopState(loop: LoopView, now: number, held: boolean): LoopState {
  if (!loop.enabled) return { kind: 'off', word: 'Off', tone: 'muted' };
  if (loop.last_error) return { kind: 'failed', word: 'Failed', tone: 'danger' };
  const last = parseTime(loop.last_run_at);
  if (!last) {
    return held ? { kind: 'held', word: 'Held', tone: 'muted' } : { kind: 'never', word: 'Not run yet', tone: 'muted' };
  }
  const every = goDurationMs(loop.every);
  if (every !== null && now > last.getTime() + every + lateGraceMs(every)) {
    return held ? { kind: 'held', word: 'Held', tone: 'muted' } : { kind: 'late', word: 'Late', tone: 'warn' };
  }
  return { kind: 'ok', word: 'OK', tone: 'ok' };
}

// Failing first, then the loops that need a look, then the ones that are fine.
const RANK: Record<LoopKind, number> = { failed: 0, late: 1, never: 2, held: 3, ok: 4, off: 5 };

/** Rows that need a look first: failed, late, never, held, ok, off; then by loopLabel(name), then by project (localeCompare). Returns a copy. */
export function sortLoops(loops: readonly LoopView[], kindOf: (loop: LoopView) => LoopKind): LoopView[] {
  return [...loops].sort(
    (a, b) =>
      RANK[kindOf(a)] - RANK[kindOf(b)] ||
      loopLabel(a.name).localeCompare(loopLabel(b.name)) ||
      a.project.localeCompare(b.project),
  );
}

export interface LoopNext {
  text: string;
  late: boolean;
  /** 0..1, how far through its interval; null when a bar would say nothing */
  fill: number | null;
}

// Under two minutes the page's 30-second refresh is too coarse for a bar to mean anything.
const MIN_BAR_MS = 120_000;
// A run due this close to now reads as "due now", not as a countdown.
const DUE_NOW_MS = 5_000;

export function loopNext(loop: LoopView, state: LoopState, now: number): LoopNext {
  if (state.kind === 'off') return { text: '—', late: false, fill: null };
  if (state.kind === 'held') return { text: 'when the pause ends', late: false, fill: null };
  const due = loopDue(loop);
  if (!due) {
    const text = state.kind === 'never' ? `first run within ${formatGoDuration(loop.every)}` : '—';
    return { text, late: false, fill: null };
  }
  let text: string;
  if (state.kind === 'late') text = `was due ${formatRelative(due, now)}`;
  else if (due.getTime() <= now + DUE_NOW_MS) text = 'due now';
  else text = formatRelative(due, now);

  let fill: number | null = null;
  const last = parseTime(loop.last_run_at);
  const every = goDurationMs(loop.every);
  if (last && every !== null && every >= MIN_BAR_MS) {
    fill = Math.min(1, Math.max(0, (now - last.getTime()) / every));
  }
  return { text, late: state.kind === 'late', fill };
}

export interface LoopVerdict {
  tone: Tone;
  main: string;
  rest?: string;
}

/** The one sentence on the page's top line: failing, then late, then paused, then how many ran on time. */
export function loopVerdict(kinds: readonly LoopKind[], linePaused: boolean): LoopVerdict {
  const count = (k: LoopKind) => kinds.filter((x) => x === k).length;
  const failed = count('failed');
  const late = count('late');
  const never = count('never');
  const held = count('held');
  const ok = count('ok');
  const off = count('off');
  const on = kinds.length - off;

  let tone: Tone;
  let main: string;
  if (failed > 0) {
    tone = 'danger';
    main = failed === 1 ? '1 loop is failing' : `${failed} loops are failing`;
  } else if (late > 0) {
    tone = 'warn';
    main = late === 1 ? '1 loop is late' : `${late} loops are late`;
  } else if (on === 0) {
    // Nothing is on, so "All 0 loops ran on time" would be false; say what is true instead.
    return { tone: 'muted', main: 'Every loop is off' };
  } else if (linePaused) {
    tone = 'muted';
    main = 'The line is paused';
  } else if (ok === 0) {
    // Nothing has run on time yet (not run, or held by a project's pause): that is not green.
    tone = 'muted';
    main = 'No loop has run yet';
  } else {
    tone = 'ok';
    main = ok < on ? `${ok} of ${on} loops ran on time` : on === 1 ? 'The 1 loop ran on time' : `All ${on} loops ran on time`;
  }

  const parts: string[] = [];
  if (failed > 0 && late > 0) parts.push(`${late} late`);
  if (failed > 0 || late > 0) parts.push(`${ok} of ${on} on time`);
  if (held > 0) parts.push(`${held} held by the pause`);
  if (never > 0) parts.push(`${never} not run yet`);
  if (off > 0) parts.push(`${off} off`);

  return { tone, main, rest: parts.length > 0 ? parts.join(' · ') : undefined };
}
