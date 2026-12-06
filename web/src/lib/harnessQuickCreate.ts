import type { Harness } from '../types';

export type NewHarnessType = 'claude-code' | 'codex' | 'agy' | 'exec';

export function harnessTypeLabel(type: string): string {
  if (type === 'claude-code') return 'Claude Code';
  if (type === 'codex') return 'Codex';
  if (type === 'agy') return 'Antigravity';
  if (type === 'exec') return 'your command';
  return type;
}

export function suggestedHarnessName(type: NewHarnessType, options: { appServer?: boolean; fullAccess?: boolean } = {}): string {
  if (type === 'codex' && options.appServer) return 'codex-app-server';
  if (options.fullAccess && type !== 'exec') return `${type === 'claude-code' ? 'claude' : type}-full-access`;
  return type === 'claude-code' ? 'claude' : type;
}

export function uniqueHarnessName(base: string, existing: string[]): string {
  if (!existing.includes(base)) return base;
  for (let n = 2; ; n += 1) if (!existing.includes(`${base}-${n}`)) return `${base}-${n}`;
}

export function validHarnessName(name: string): boolean {
  return /^[a-z0-9-]+$/.test(name);
}

/** Keep a Codex profile's read-only sandbox when the editor moves it to a new harness. */
export function codexArgsAreReadOnly(args: string[] = []): boolean {
  let sandbox = '';
  const set = (value: string) => {
    const mode = value.trim().replace(/^['"]|['"]$/g, '');
    if (mode === 'read-only' || mode === 'workspace-write' || mode === 'danger-full-access') sandbox = mode;
  };
  const config = (value: string) => {
    const match = /^sandbox_mode=(.*)$/.exec(value.trim());
    if (match) set(match[1]);
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--sandbox' || arg === '-s') set(args[i + 1] ?? '');
    else if (arg.startsWith('--sandbox=')) set(arg.slice('--sandbox='.length));
    else if (arg === '--full-auto' || arg === '--approve-for-me') set('workspace-write');
    else if (arg === '--dangerously-bypass-approvals-and-sandbox') set('danger-full-access');
    else if (arg === '-c' || arg === '--config') config(args[i + 1] ?? '');
    else if (arg.startsWith('-c=') || arg.startsWith('--config=')) config(arg.slice(arg.indexOf('=') + 1));
  }
  return sandbox === 'read-only';
}

/** The Claude CLI's Plan mode is read-only; keep it explicit when replacing its harness. */
export function claudeArgsArePlan(args: string[] = []): boolean {
  let mode = '';
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--permission-mode') mode = args[i + 1] ?? '';
    else if (arg.startsWith('--permission-mode=')) mode = arg.slice('--permission-mode='.length);
  }
  return mode === 'plan';
}

/** Return a role-level choice for a restriction supplied by the source harness arguments. */
export function inheritedReadOnlyMode(type: string | undefined, args: string[] = []): string | undefined {
  if (type === 'codex' && codexArgsAreReadOnly(args)) return 'read-only';
  if (type === 'claude-code' && claudeArgsArePlan(args)) return 'plan';
  return undefined;
}

export function buildHarness(type: NewHarnessType, fullAccess: boolean, appServer: boolean, command: string): Harness {
  if (type === 'claude-code') return { type, claude: fullAccess ? { full_access: true } : undefined };
  if (type === 'codex') return { type, codex: fullAccess || appServer ? { full_access: fullAccess, app_server: appServer } : undefined };
  if (type === 'agy') return { type, agy: fullAccess ? { full_access: true } : undefined };
  return { type, command: parseCommand(command) };
}

/** Parse the small shell-like command syntax shown in the editor without invoking a shell. */
export function parseCommand(command: string): string[] {
  const args: string[] = [];
  let value = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let started = false;
  // Parse the original string: trim() would remove the space in a valid final `word\\ ` escape.
  for (const char of command) {
    if (escaped) {
      value += quote === '"' && char !== '"' && char !== '\\' ? `\\${char}` : char;
      escaped = false;
      started = true;
    } else if (char === '\\' && quote !== "'") {
      escaped = true;
      started = true;
    } else if (quote) {
      if (char === quote) quote = null;
      else value += char;
      started = true;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(value);
      value = '';
      started = false;
    } else {
      value += char;
      started = true;
    }
  }
  if (escaped) throw new Error('Finish the escape at the end of Command.');
  if (quote) throw new Error('Close the quote in Command.');
  if (started) args.push(value);
  if (!args[0]) throw new Error('Enter a program for this harness.');
  return args;
}
