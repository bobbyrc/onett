// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAY_MS, useChanged } from './useChanged';

type Row = { id: string; status: string };
const key = (r: Row) => r.id;
const sig = (r: Row) => r.status;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useChanged', () => {
  it('marks nothing for the first data', () => {
    const { result } = renderHook(({ rows }) => useChanged(rows, key, sig), {
      initialProps: { rows: [{ id: 'a', status: 'ok' }] as Row[] },
    });
    expect(result.current.changed.size).toBe(0);
    expect(result.current.entered.size).toBe(0);
  });

  it('marks a row whose signature changed', () => {
    const { result, rerender } = renderHook(({ rows }) => useChanged(rows, key, sig), {
      initialProps: { rows: [{ id: 'a', status: 'ok' }] as Row[] },
    });
    rerender({ rows: [{ id: 'a', status: 'failed' }] });
    expect([...result.current.changed]).toEqual(['a']);
    expect(result.current.entered.size).toBe(0);
  });

  it('marks a new key as entered', () => {
    const { result, rerender } = renderHook(({ rows }) => useChanged(rows, key, sig), {
      initialProps: { rows: [{ id: 'a', status: 'ok' }] as Row[] },
    });
    rerender({ rows: [{ id: 'a', status: 'ok' }, { id: 'b', status: 'ok' }] });
    expect([...result.current.entered]).toEqual(['b']);
    expect(result.current.changed.size).toBe(0);
  });

  it('clears the marks after SAY_MS', () => {
    const { result, rerender } = renderHook(({ rows }) => useChanged(rows, key, sig), {
      initialProps: { rows: [{ id: 'a', status: 'ok' }] as Row[] },
    });
    rerender({ rows: [{ id: 'a', status: 'failed' }, { id: 'b', status: 'ok' }] });
    expect(result.current.changed.size).toBe(1);
    act(() => {
      vi.advanceTimersByTime(SAY_MS);
    });
    expect(result.current.changed.size).toBe(0);
    expect(result.current.entered.size).toBe(0);
  });

  it('marks nothing when the scope changes, such as another filter', () => {
    const { result, rerender } = renderHook(({ rows, scope }) => useChanged(rows, key, sig, scope), {
      initialProps: { rows: [{ id: 'a', status: 'ok' }] as Row[], scope: 'all' },
    });
    rerender({ rows: [{ id: 'b', status: 'ok' }], scope: 'failed' });
    expect(result.current.entered.size).toBe(0);
    expect(result.current.changed.size).toBe(0);
  });
});
