import { describe, expect, it } from 'vitest';
import { buildHarness, codexArgsAreReadOnly, harnessTypeLabel, parseCommand, suggestedHarnessName, uniqueHarnessName, validHarnessName } from './harnessQuickCreate';

describe('quick harness creation', () => {
  it('labels supported types and suggests unique names', () => {
    expect(harnessTypeLabel('codex')).toBe('Codex');
    expect(suggestedHarnessName('codex', { appServer: true })).toBe('codex-app-server');
    expect(uniqueHarnessName('codex-app-server', ['codex-app-server', 'codex-app-server-2'])).toBe('codex-app-server-3');
  });

  it('accepts only lower-case letters, digits and dashes in harness names', () => {
    expect(validHarnessName('codex-2')).toBe(true);
    expect(validHarnessName('Codex_2')).toBe(false);
  });

  it('builds only options supported by the selected type', () => {
    expect(buildHarness('codex', false, true, '')).toEqual({ type: 'codex', codex: { full_access: false, app_server: true } });
    expect(buildHarness('claude-code', true, false, '')).toEqual({ type: 'claude-code', claude: { full_access: true } });
    expect(buildHarness('exec', false, false, './my-agent.sh --json')).toEqual({ type: 'exec', command: ['./my-agent.sh', '--json'] });
    expect(buildHarness('exec', false, false, '"./my agent.sh" --label "Code review"')).toEqual({ type: 'exec', command: ['./my agent.sh', '--label', 'Code review'] });
    expect(parseCommand("agent --label 'Code review' --path a\\ b")).toEqual(['agent', '--label', 'Code review', '--path', 'a b']);
    expect(parseCommand('agent --pattern "\\d+"')).toEqual(['agent', '--pattern', '\\d+']);
    expect(parseCommand('agent --label trailing\\ ')).toEqual(['agent', '--label', 'trailing ']);
    expect(() => parseCommand('agent --label "unfinished')).toThrow('Close the quote');
    expect(() => parseCommand('"" --flag')).toThrow('Enter a program');
    expect(() => parseCommand('agent trailing\\')).toThrow('Finish the escape');
  });

  it('recognizes the effective Codex sandbox selected by harness arguments', () => {
    expect(codexArgsAreReadOnly(['--sandbox', 'read-only'])).toBe(true);
    expect(codexArgsAreReadOnly(['-c', 'sandbox_mode="read-only"'])).toBe(true);
    expect(codexArgsAreReadOnly(['--sandbox', 'read-only', '--full-auto'])).toBe(false);
    expect(codexArgsAreReadOnly(['--sandbox', 'workspace-write'])).toBe(false);
  });
});
