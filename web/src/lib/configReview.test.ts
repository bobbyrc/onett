import { describe, expect, it } from 'vitest';
import type { SchemaNode } from '../types';
import { reviewLines, showValue } from './configReview';

describe('showValue', () => {
  it('words each kind of value', () => {
    expect(showValue(undefined)).toBe('not set');
    expect(showValue('')).toBe('(empty)');
    expect(showValue('abc')).toBe('abc');
    expect(showValue(3)).toBe('3');
    expect(showValue(true)).toBe('on');
    expect(showValue(false)).toBe('off');
    expect(showValue({ a: 1 })).toBe('{"a":1}');
  });

  it('cuts long JSON at 80 characters', () => {
    const out = showValue(['x'.repeat(200)]);
    expect(out).toHaveLength(81);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('reviewLines', () => {
  const saved = { limits: { max: 2 } };
  it('shows a set over an existing value', () => {
    expect(reviewLines(saved, [{ op: 'set', path: ['limits', 'max'], value: 5 }])).toEqual([
      { path: 'limits.max', from: '2', to: '5' },
    ]);
  });
  it('shows a new key as not set before', () => {
    expect(reviewLines(saved, [{ op: 'set', path: ['limits', 'min'], value: 1 }])[0]).toMatchObject({ from: 'not set', to: '1' });
  });
  it('shows a delete as removed', () => {
    expect(reviewLines(saved, [{ op: 'delete', path: ['limits', 'max'] }])[0]).toEqual({ path: 'limits.max', from: '2', to: 'removed' });
  });
  it('hides a pasted secret when the schema is given', () => {
    const schema: SchemaNode = {
      key: '',
      type: 'section',
      fields: [{ key: 'github', type: 'section', fields: [{ key: 'token_env', type: 'string', secret_env: true }] }],
    };
    const change = { op: 'set' as const, path: ['github', 'token_env'], value: 'ghp_abc123' };
    expect(reviewLines({}, [change], schema)[0].to).toBe('(hidden: not a variable name)');
    expect(reviewLines({}, [{ ...change, value: 'GH_TOKEN' }], schema)[0].to).toBe('GH_TOKEN');
    expect(reviewLines({}, [change])[0].to).toBe('ghp_abc123');
  });
});
