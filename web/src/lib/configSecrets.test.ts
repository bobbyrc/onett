import { describe, expect, it } from 'vitest';
import type { ConfigChange, SchemaNode } from '../types';
import { carriesSecret } from './configSecrets';

const schema: SchemaNode = {
  key: '',
  type: 'section',
  fields: [
    { key: 'name', type: 'string' },
    {
      key: 'channels',
      type: 'list',
      item: {
        key: 'channel',
        type: 'section',
        fields: [
          { key: 'type', type: 'string' },
          {
            key: 'options',
            type: 'variant',
            discriminator: 'type',
            variants: {
              telegram: { key: '', type: 'section', fields: [{ key: 'bot_token_env', type: 'string', secret_env: true }] },
              discord: { key: '', type: 'section', fields: [{ key: 'username', type: 'string' }] },
            },
          },
        ],
      },
    },
    {
      key: 'github',
      type: 'section',
      fields: [{ key: 'token_env', type: 'string', secret_env: true }],
    },
  ],
};
const set = (path: string[], value: unknown): ConfigChange => ({ op: 'set', path, value });
const TOKEN = '123456:ABC-def_ghi';

describe('carriesSecret', () => {
  it('accepts a valid variable name', () => {
    expect(carriesSecret(schema, set(['github', 'token_env'], 'GITHUB_TOKEN'))).toBe(false);
  });
  it('catches a token-like string at a secret_env field', () => {
    expect(carriesSecret(schema, set(['github', 'token_env'], TOKEN))).toBe(true);
  });
  it('catches one inside a whole-entry set', () => {
    expect(carriesSecret(schema, set(['github'], { token_env: TOKEN }))).toBe(true);
    expect(carriesSecret(schema, set(['channels'], [{ type: 'telegram', options: { bot_token_env: TOKEN } }]))).toBe(true);
  });
  it('catches one inside a variant\'s options', () => {
    expect(carriesSecret(schema, set(['channels', '0', 'options'], { bot_token_env: TOKEN }))).toBe(true);
    expect(carriesSecret(schema, set(['channels', '0', 'options', 'bot_token_env'], TOKEN))).toBe(true);
    expect(carriesSecret(schema, set(['channels', '0', 'options', 'bot_token_env'], 'TG_TOKEN'))).toBe(false);
  });
  it('ignores a field that is not secret_env, an empty value, an unknown path and a delete', () => {
    expect(carriesSecret(schema, set(['name'], TOKEN))).toBe(false);
    expect(carriesSecret(schema, set(['channels', '0', 'options'], { username: TOKEN }))).toBe(false);
    expect(carriesSecret(schema, set(['github', 'token_env'], ''))).toBe(false);
    expect(carriesSecret(schema, set(['nope', 'x'], TOKEN))).toBe(false);
    expect(carriesSecret(schema, { op: 'delete', path: ['github', 'token_env'] })).toBe(false);
  });
});
