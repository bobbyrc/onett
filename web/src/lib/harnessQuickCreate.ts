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
  return { type, command: command.trim().split(/\s+/).filter(Boolean) };
}
