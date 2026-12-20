import { describe, expect, it } from 'vitest';
import type { SchemaNode } from '../types';
import { findTerms, foundPaths, rowMatches, settingRows } from './configFind';

const str = (key: string, help?: string): SchemaNode => ({ key, type: 'string', help });
const schema: SchemaNode = {
  key: '',
  type: 'section',
  fields: [
    {
      key: 'limits',
      type: 'section',
      fields: [{ key: 'max_concurrent_runs', type: 'int', help: 'How many runs at once.' }, str('stall_timeout')],
    },
    {
      key: 'agents',
      type: 'map',
      item: { key: 'agent', type: 'section', fields: [str('model', 'The model to ask for.')] },
    },
    { key: 'env', type: 'map', item: str('value') },
    { key: 'checks', type: 'list', item: str('check') },
    {
      key: 'channels',
      type: 'list',
      item: {
        key: 'channel',
        type: 'section',
        fields: [
          str('type'),
          {
            key: 'options',
            type: 'variant',
            discriminator: 'type',
            variants: {
              telegram: { key: '', type: 'section', fields: [str('bot_token_env')] },
              discord: { key: '', type: 'section', fields: [str('username')] },
            },
          },
        ],
      },
    },
  ],
};
const field = (key: string) => schema.fields!.find((f) => f.key === key)!;
const dottedRows = (key: string, document: unknown) =>
  settingRows(field(key), [key], document).map((r) => r.path.join('.'));

describe('findTerms', () => {
  it('splits and lower-cases', () => {
    expect(findTerms('  Stall   TIMEOUT ')).toEqual(['stall', 'timeout']);
  });
  it('is empty for nothing or spaces', () => {
    expect(findTerms('')).toEqual([]);
    expect(findTerms('   ')).toEqual([]);
  });
});

describe('rowMatches', () => {
  const row = { path: ['limits', 'max_concurrent_runs'], node: field('limits').fields![0] };
  it('matches the name, the help and the path', () => {
    expect(rowMatches(row, ['concurrent'])).toBe(true);
    expect(rowMatches(row, ['once'])).toBe(true);
    expect(rowMatches(row, ['limits.max'])).toBe(true);
  });
  it('needs every term', () => {
    expect(rowMatches(row, ['runs', 'once'])).toBe(true);
    expect(rowMatches(row, ['runs', 'zzz'])).toBe(false);
  });
  it('matches nothing without terms', () => {
    expect(rowMatches(row, [])).toBe(false);
  });
});

describe('settingRows', () => {
  it('gives a section and its fields', () => {
    expect(dottedRows('limits', {})).toEqual(['limits', 'limits.max_concurrent_runs', 'limits.stall_timeout']);
  });
  it('gives one set per map entry in the document', () => {
    const doc = { agents: { a: {}, b: {} } };
    expect(dottedRows('agents', doc)).toEqual(['agents', 'agents.a.model', 'agents.b.model']);
    expect(dottedRows('agents', {})).toEqual(['agents']);
  });
  it('gives only the block for scalar maps and lists', () => {
    expect(dottedRows('env', { env: { A: 'x' } })).toEqual(['env']);
    expect(dottedRows('checks', { checks: ['a', 'b'] })).toEqual(['checks']);
  });
  it('gives one set per list element and only the selected variant', () => {
    const doc = { channels: [{ type: 'telegram' }, { type: 'discord' }] };
    expect(dottedRows('channels', doc)).toEqual([
      'channels',
      'channels.0.type',
      'channels.0.options',
      'channels.0.options.bot_token_env',
      'channels.1.type',
      'channels.1.options',
      'channels.1.options.username',
    ]);
  });
  it('gives one row for a variant whose type is unknown', () => {
    expect(dottedRows('channels', { channels: [{}] })).toEqual(['channels', 'channels.0.type', 'channels.0.options']);
  });
});

describe('foundPaths', () => {
  const sections = [{ path: ['limits'], node: field('limits') }, { path: ['agents'], node: field('agents') }];
  it('returns dotted paths', () => {
    const doc = { agents: { a: {} } };
    expect([...foundPaths(sections, doc, ['model'])]).toEqual(['agents.a.model']);
    expect([...foundPaths(sections, doc, ['stall'])]).toEqual(['limits.stall_timeout']);
  });
  it('is empty without terms', () => {
    expect(foundPaths(sections, {}, []).size).toBe(0);
  });
  it('never looks at values', () => {
    const doc = { limits: { stall_timeout: 'hunter2-secret' } };
    expect(foundPaths(sections, doc, ['hunter2']).size).toBe(0);
  });
});
