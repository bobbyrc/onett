import { describe, expect, it } from 'vitest';
import type { TaskChange } from '../types';
import { checkWords, checksView, durationWords, filesView } from './evidence';

describe('filesView', () => {
  it('is unknown for an undefined change', () => {
    expect(filesView(undefined)).toEqual({ known: false, files: [], additions: 0, deletions: 0, most: 0, truncated: false });
  });

  it('is unknown when the change has no file list, even with the truncation flag', () => {
    const view = filesView({ files_truncated: false } as TaskChange);
    expect(view).toMatchObject({ known: false, files: [], truncated: false });
  });

  it('is known and empty for an empty file list', () => {
    expect(filesView({ files: [], files_truncated: false })).toMatchObject({ known: true, files: [], additions: 0, most: 0 });
  });

  it('sums the lines and finds the largest file', () => {
    const view = filesView({
      files: [
        { path: 'a.ts', additions: 3, deletions: 1 },
        { path: 'b.ts', additions: 10, deletions: 2 },
        { path: 'c.ts', additions: 0, deletions: 4 },
      ],
      files_truncated: false,
    });
    expect(view).toMatchObject({ known: true, additions: 13, deletions: 7, most: 12, truncated: false });
  });

  it('reports a truncated list', () => {
    expect(filesView({ files: [{ path: 'a', additions: 1, deletions: 0 }], files_truncated: true }).truncated).toBe(true);
  });
});

describe('checksView', () => {
  it('is unknown for an undefined change', () => {
    expect(checksView(undefined)).toEqual({ known: false, checks: [], passed: 0, total: 0 });
  });

  it('is known and empty for an empty check list', () => {
    expect(checksView({ checks: [], files_truncated: false })).toEqual({ known: true, checks: [], passed: 0, total: 0 });
  });

  it('counts only the passed checks of the total', () => {
    const view = checksView({
      checks: [
        { name: 'a', status: 'passed' },
        { name: 'b', status: 'passed' },
        { name: 'c', status: 'running' },
        { name: 'd', status: 'failed' },
      ],
      files_truncated: false,
    });
    expect(view).toMatchObject({ known: true, passed: 2, total: 4 });
  });

  it('never counts a running or skipped check as passed', () => {
    const view = checksView({ checks: [{ name: 'a', status: 'skipped' }, { name: 'b', status: 'running' }], files_truncated: false });
    expect(view.passed).toBe(0);
  });
});

describe('checkWords', () => {
  it.each([
    ['passed', 'Passed', 'ok'],
    ['failed', 'Failed', 'danger'],
    ['running', 'Running', 'info'],
    ['skipped', 'Skipped', 'muted'],
  ] as const)('%s reads %s in %s', (status, word, tone) => {
    expect(checkWords(status)).toEqual({ word, tone });
  });

  it('falls back to the status itself in muted for an unknown status', () => {
    expect(checkWords('queued' as never)).toEqual({ word: 'queued', tone: 'muted' });
  });
});

describe('durationWords', () => {
  it('is empty for an unknown duration', () => {
    expect(durationWords(undefined)).toBe('');
  });

  it('shows milliseconds under a second', () => {
    expect(durationWords(0)).toBe('0ms');
    expect(durationWords(999)).toBe('999ms');
  });

  it('shows whole seconds under a minute', () => {
    expect(durationWords(1000)).toBe('1s');
    expect(durationWords(59_999)).toBe('59s');
  });

  it('shows minutes with seconds padded to two digits', () => {
    expect(durationWords(60_000)).toBe('1m 00s');
    expect(durationWords(184_500)).toBe('3m 04s');
  });
});
