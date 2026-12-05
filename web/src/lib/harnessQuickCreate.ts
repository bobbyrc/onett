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
