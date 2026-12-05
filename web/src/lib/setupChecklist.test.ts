import { describe, expect, it } from 'vitest';
import { setupIncomplete, setupSteps } from './setupChecklist';

const secret = (name: string, set: boolean, refs: string[] = ['x']) => ({ name, set, referenced_by: refs });

describe('setupSteps', () => {
  it('leaves out steps whose data is missing', () => {
    expect(setupSteps({})).toEqual([]);
    expect(setupSteps({ stats: { owner_unreachable: false } }).map((s) => s.id)).toEqual(['reach']);
  });

  it('shows everything unchecked on a fresh install', () => {
    const steps = setupSteps({
      projects: [],
      agents: [{ name: 'coder', disabled: true, harness_cli_found: true }],
      stats: { owner_unreachable: true },
      secrets: [secret('TELEGRAM_BOT_TOKEN', false)],
    });
    expect(steps.map((s) => [s.id, s.done])).toEqual([
      ['project', false],
      ['agents', false],
      ['policy', false],
      ['reach', false],
      ['secrets', false],
    ]);
    expect(steps.find((s) => s.id === 'secrets')?.detail).toContain('TELEGRAM_BOT_TOKEN');
    expect(setupIncomplete(steps)).toBe(true);
  });

  it('checks each step off as it is done, and the default policy counts', () => {
    const steps = setupSteps({
      projects: [{ name: 'app', policy: '' }],
      agents: [{ name: 'coder', disabled: false, harness_type: 'claude-code', harness_cli_found: true }],
      stats: { owner_unreachable: false },
      secrets: [secret('A', true), secret('B', false, [])],
    });
    expect(steps.every((s) => s.done)).toBe(true);
    expect(setupIncomplete(steps)).toBe(false);
  });

  it('needs an enabled agent whose CLI was found', () => {
    const agents = (list: { disabled: boolean; harness_type?: string; harness_cli_found?: boolean }[]) =>
      setupSteps({ agents: list.map((a, i) => ({ name: `a${i}`, ...a })) })[0];
    expect(agents([{ disabled: false, harness_type: 'codex', harness_cli_found: false }]).done).toBe(false);
    expect(agents([{ disabled: true, harness_type: 'codex', harness_cli_found: true }]).done).toBe(false);
    const mixed = agents([
      { disabled: false, harness_type: 'claude-code', harness_cli_found: true },
      { disabled: false, harness_type: 'codex', harness_cli_found: false },
    ]);
    expect(mixed.done).toBe(true);
    expect(mixed.detail).toContain('1 enabled with no CLI found');
  });

  it('lets commandless agents satisfy setup without counting them as command lookups', () => {
    const step = (list: { harness_type: string; harness_cli_found?: boolean }[]) =>
      setupSteps({ agents: list.map((a, i) => ({ name: `a${i}`, disabled: false, ...a })) })[0];
    expect(step([{ harness_type: 'fake' }])).toMatchObject({
      done: true,
      label: 'Agent setup',
      detail: '1 enabled agent does not require an external command',
    });
    expect(step([
      { harness_type: 'fake', harness_cli_found: false },
      { harness_type: 'claude-code', harness_cli_found: undefined },
    ])).toMatchObject({
      done: true,
      detail: '1 command checks unavailable; 1 enabled agent does not require an external command',
    });
  });

  it('distinguishes a missing command from an unavailable lookup', () => {
    const step = (found?: boolean) => setupSteps({ agents: [{ name: 'coder', disabled: false, harness_type: 'codex', harness_cli_found: found }] })[0];
    expect(step(false)).toMatchObject({ done: false, detail: 'No enabled agent has its CLI installed: run onett doctor.' });
    expect(step(undefined)).toMatchObject({ done: false, detail: 'Command check unavailable for enabled agents.' });
  });

  it('uses the redacted command diagnostic when available', () => {
    const step = (harness_command_check: 'found' | 'missing' | 'not_required' | 'unavailable') =>
      setupSteps({ agents: [{ name: 'agent', disabled: false, harness_command_check, harness_cli_found: true, harness_type: 'unknown' }] })[0];
    expect(step('found')).toMatchObject({ done: true, detail: 'Command found for 1 enabled agent' });
    expect(step('missing').done).toBe(false);
    expect(step('not_required')).toMatchObject({ done: true, detail: '1 enabled agent does not require an external command' });
    expect(step('unavailable')).toMatchObject({ done: false, detail: 'Command check unavailable for enabled agents.' });
  });

  it('counts only confirmed command-based adapters as commands found in mixed setups', () => {
    const step = setupSteps({ agents: [
      { name: 'claude', disabled: false, harness_type: 'claude-code', harness_command_check: 'found' },
      { name: 'fake', disabled: false, harness_type: 'fake', harness_command_check: 'not_required' },
      { name: 'legacy', disabled: false, harness_type: 'codex', harness_cli_found: undefined },
      { name: 'unknown', disabled: false, harness_type: 'future', harness_command_check: 'unavailable' },
    ] })[0];
    expect(step).toMatchObject({
      label: 'Agent setup',
      done: true,
      detail: 'Command found for 1 enabled agent; 2 command checks unavailable; 1 enabled agent does not require an external command',
    });
  });

  it('is not incomplete before anything loads', () => {
    expect(setupIncomplete(setupSteps({}))).toBe(false);
  });
});
