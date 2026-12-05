import { describe, expect, it } from 'vitest';
import type { AgentView } from '../types';
import { agentEntryOf, agentHarnessType, harnessTypeLabel, isUndefinedRef, refOptions } from './configRefs';

const builtin = (name: string, disabled = false, harness = 'claude'): AgentView => ({ name, disabled, harness }) as AgentView;

describe('refOptions', () => {
  const draft = {
    harnesses: { claude: { type: 'claude-code' }, newone: { type: 'codex' } },
    agents: { engineer: { harness: 'claude' }, old: { harness: 'claude', disabled: true } },
    projects: { p: { agents: { local: { harness: 'claude' } } }, q: {} },
    policies: { default: {}, strict: {} },
  };

  it('lists harness keys from the draft, sorted', () => {
    expect(refOptions('harnesses', draft, ['agents', 'engineer', 'harness']).map((o) => o.value)).toEqual(['claude', 'newone']);
  });

  it('lists agents of the file and built-in ones, marking removed agents', () => {
    const options = refOptions('agents', draft, ['routing', 'bugfix'], [builtin('reviewer'), builtin('engineer')]);
    expect(options).toEqual([
      { value: 'engineer', label: 'engineer' },
      { value: 'old', label: 'old (removed)' },
      { value: 'reviewer', label: 'reviewer' },
    ]);
  });

  it("adds the project's own agents under that project only", () => {
    expect(refOptions('agents', draft, ['projects', 'p', 'routing', 'bugfix']).map((o) => o.value)).toContain('local');
    expect(refOptions('agents', draft, ['projects', 'q', 'routing', 'bugfix']).map((o) => o.value)).not.toContain('local');
  });

  it('lists policies and projects', () => {
    expect(refOptions('policies', draft, ['projects', 'p', 'policy']).map((o) => o.value)).toEqual(['default', 'strict']);
    expect(refOptions('projects', draft, ['self_project']).map((o) => o.value)).toEqual(['p', 'q']);
  });

  it('is empty when the map is missing', () => {
    expect(refOptions('policies', {}, ['x'])).toEqual([]);
  });
});

describe('isUndefinedRef', () => {
  it('is true only for a set value that is not an option', () => {
    const options = [{ value: 'a', label: 'a' }];
    expect(isUndefinedRef(options, 'b')).toBe(true);
    expect(isUndefinedRef(options, 'a')).toBe(false);
    expect(isUndefinedRef(options, undefined)).toBe(false);
    expect(isUndefinedRef(options, '')).toBe(false);
  });
});

describe('agent settings', () => {
  it('finds the entry of a harness-worded setting', () => {
    expect(agentEntryOf(['agents', 'x', 'model'])).toEqual(['agents', 'x']);
    expect(agentEntryOf(['projects', 'p', 'agents', 'x', 'effort'])).toEqual(['projects', 'p', 'agents', 'x']);
    expect(agentEntryOf(['agents', 'x', 'harness'])).toBeUndefined();
    expect(agentEntryOf(['projects', 'p', 'model'])).toBeUndefined();
  });

  it('reads the type from the entry, then the global agent, then the built-in one', () => {
    const draft = {
      harnesses: { a: { type: 'codex' }, b: { type: 'claude-code' } },
      agents: { x: { harness: 'a' } },
      projects: { p: { agents: { x: {}, y: { harness: 'b' } } } },
    };
    expect(agentHarnessType(draft, ['agents', 'x'])).toBe('codex');
    expect(agentHarnessType(draft, ['projects', 'p', 'agents', 'x'])).toBe('codex');
    expect(agentHarnessType(draft, ['projects', 'p', 'agents', 'y'])).toBe('claude-code');
    expect(agentHarnessType(draft, ['agents', 'z'], [builtin('z', false, 'b')])).toBe('claude-code');
    expect(agentHarnessType(draft, ['agents', 'z'])).toBeUndefined();
  });
});

describe('harnessTypeLabel', () => {
  it('names the known types and leaves others alone', () => {
    expect(harnessTypeLabel('claude-code')).toBe('Claude Code (claude-code)');
    expect(harnessTypeLabel('codex')).toBe('Codex (codex)');
    expect(harnessTypeLabel('agy')).toBe('Antigravity (agy)');
    expect(harnessTypeLabel('exec')).toBe('Custom command (exec)');
    expect(harnessTypeLabel('fake')).toBe('fake');
  });
});
