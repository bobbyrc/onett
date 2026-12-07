import { describe, expect, it } from 'vitest';
import { isHarnessEntry, showHarnessField } from './harnessSections';

const draft = {
  harnesses: {
    claude: { type: 'claude-code' },
    codex: { type: 'codex', codex: { app_server: true } },
    mixed: { type: 'codex', claude: { full_access: true } },
    untyped: {},
    runner: { type: 'exec' },
  },
};

describe('showHarnessField', () => {
  it('shows only the provider section of the harness type', () => {
    const entry = ['harnesses', 'codex'];
    expect(showHarnessField(entry, 'codex', draft)).toBe(true);
    expect(showHarnessField(entry, 'claude', draft)).toBe(false);
    expect(showHarnessField(entry, 'agy', draft)).toBe(false);
    expect(showHarnessField(['harnesses', 'claude'], 'claude', draft)).toBe(true);
    expect(showHarnessField(['harnesses', 'claude'], 'codex', draft)).toBe(false);
  });

  it('keeps every other field, whatever the type', () => {
    for (const key of ['type', 'command', 'price', 'billing', 'isolate']) {
      expect(showHarnessField(['harnesses', 'runner'], key, draft)).toBe(true);
    }
  });

  it('keeps a section of the wrong type visible while the file holds a value there', () => {
    expect(showHarnessField(['harnesses', 'mixed'], 'claude', draft)).toBe(true);
    expect(showHarnessField(['harnesses', 'mixed'], 'agy', draft)).toBe(false);
  });

  it('shows no provider section until a type is chosen, and none for exec', () => {
    expect(showHarnessField(['harnesses', 'untyped'], 'codex', draft)).toBe(false);
    expect(showHarnessField(['harnesses', 'runner'], 'claude', draft)).toBe(false);
  });

  it('leaves sections outside a harness entry alone', () => {
    expect(isHarnessEntry(['harnesses'])).toBe(false);
    expect(showHarnessField(['projects', 'demo'], 'codex', draft)).toBe(true);
    expect(showHarnessField(['harnesses', 'codex', 'codex'], 'claude', draft)).toBe(true);
  });
});
