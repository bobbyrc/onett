// Reads a task's change (its files and checks) into the counts and words the task page shows. A
// missing list is "unknown", which is not the same as an empty one. Pure rules, no DOM.
import type { TaskChange, TaskChangeFile, TaskCheck } from '../types';
import type { Tone } from './status';

export interface FilesView {
  known: boolean;
  files: TaskChangeFile[];
  additions: number;
  deletions: number;
  /** The most lines changed in one file (additions plus deletions); 0 when there are none. */
  most: number;
  truncated: boolean;
}

export interface ChecksView {
  known: boolean;
  checks: TaskCheck[];
  passed: number;
  total: number;
}

export function filesView(change: TaskChange | undefined): FilesView {
  const files = change?.files ?? [];
  return {
    known: change?.files !== undefined,
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    most: files.reduce((max, file) => Math.max(max, file.additions + file.deletions), 0),
    truncated: change?.files_truncated === true,
  };
}

export function checksView(change: TaskChange | undefined): ChecksView {
  const checks = change?.checks ?? [];
  return {
    known: change?.checks !== undefined,
    checks,
    passed: checks.filter((check) => check.status === 'passed').length,
    total: checks.length,
  };
}

const CHECK_WORDS: Record<string, { word: string; tone: Tone }> = {
  passed: { word: 'Passed', tone: 'ok' },
  failed: { word: 'Failed', tone: 'danger' },
  running: { word: 'Running', tone: 'info' },
  skipped: { word: 'Skipped', tone: 'muted' },
};

/** The word and tone for a check's status. A check that is running or skipped never counts as passed. */
export function checkWords(status: TaskCheck['status']): { word: string; tone: Tone } {
  return CHECK_WORDS[status] ?? { word: status, tone: 'muted' };
}

/** A duration as "450ms", "12s" or "3m 04s". Empty when unknown. */
export function durationWords(ms: number | undefined): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  const total = Math.floor(ms / 1000);
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
}
