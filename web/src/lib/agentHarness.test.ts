import { describe, expect, it } from 'vitest';
import { blankForm } from './agentChanges';
import { optionLabel, pickerOptions, switchHarness } from './agentHarness';

const efforts = [
  { value: 'low', label: 'Low' },
  { value: 'high', label: 'High' },
];

describe('pickerOptions', () => {
  it('is the harness list when the value is empty or in it', () => {
    expect(pickerOptions(efforts, '')).toEqual(efforts);
    expect(pickerOptions(efforts, 'high')).toEqual(efforts);
  });

  it('keeps a value the list does not have', () => {
    expect(pickerOptions(efforts, 'max')).toEqual([...efforts, { value: 'max', label: 'max' }]);
  });
});

describe('optionLabel', () => {
  it('marks a dangerous choice', () => {
    expect(optionLabel({ value: 'danger-full-access', label: 'Full access', dangerous: true })).toBe('Full access (skips safety checks)');
    expect(optionLabel({ value: 'read-only', label: 'Read-only' })).toBe('Read-only');
  });
});

describe('switchHarness', () => {
  const types: Record<string, string> = { claude: 'claude-code', codex: 'codex', 'codex-full': 'codex' };
  const typeOf = (name: string) => types[name];
  const form = { ...blankForm(), harness: 'claude', model: 'opus', effort: 'high', permissionMode: 'auto' };

  it('clears model, effort and permission mode on a harness of another type', () => {
    expect(switchHarness(form, 'codex', typeOf)).toMatchObject({ harness: 'codex', model: '', effort: '', permissionMode: '' });
  });

  it('keeps them on a harness of the same type', () => {
    const codex = { ...form, harness: 'codex', model: 'gpt-6.2-sol' };
    expect(switchHarness(codex, 'codex-full', typeOf)).toMatchObject({ harness: 'codex-full', model: 'gpt-6.2-sol', effort: 'high' });
  });

  it('keeps what was typed before the first harness is picked', () => {
    expect(switchHarness({ ...form, harness: '' }, 'codex', typeOf)).toMatchObject({ harness: 'codex', model: 'opus' });
  });
});
