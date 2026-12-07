import { describe, expect, it } from 'vitest';
import { clipTitle, waitsFor } from './taskWhy';

describe('waitsFor', () => {
  const titles = new Map([['a', 'Publish screenshots']]);
  it('names a loaded dependency and counts the rest', () => {
    expect(waitsFor({ status: 'queued', waiting_on: ['a', 'b', 'c'] }, titles)).toEqual({ id: 'a', title: 'Publish screenshots', more: 2 });
  });
  it('leaves the title empty when the dependency is not loaded, so the page shows an id chip', () => {
    expect(waitsFor({ status: 'queued', waiting_on: ['zz'] }, titles)).toEqual({ id: 'zz', title: '', more: 0 });
  });
  it('is null for a task that waits for nothing or is not queued', () => {
    expect(waitsFor({ status: 'queued', waiting_on: [] }, titles)).toBeNull();
    expect(waitsFor({ status: 'running', waiting_on: ['a'] }, titles)).toBeNull();
  });
});

describe('clipTitle', () => {
  it('cuts to 60 characters with an ellipsis', () => {
    const out = clipTitle('x'.repeat(100));
    expect(out).toHaveLength(60);
    expect(out.endsWith('…')).toBe(true);
    expect(clipTitle('short')).toBe('short');
  });
});
