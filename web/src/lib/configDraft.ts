// Unsaved config edits kept across a page change. The app cannot block navigation, so a click on
// another page used to throw the edits away; here they wait in sessionStorage (this tab only),
// tagged with the signed-in name so another account never sees them. Every function treats a
// blocked store or bad JSON as "no draft".
import type { ConfigChange } from '../types';

const VISUAL_KEY = 'onett.config.draft';
const YAML_KEY = 'onett.config.yaml-draft';

function read(key: string): Record<string, unknown> | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is blocked or full: the edits simply do not survive leaving the page.
  }
}

/** The visual editor's unsaved changes kept for `user`, only if they were typed against file `version`; else []. */
export function loadDraft(user: string, version: string): ConfigChange[] {
  const stored = read(VISUAL_KEY);
  if (!stored || stored.user !== user || stored.version !== version || !Array.isArray(stored.changes)) return [];
  return stored.changes as ConfigChange[];
}

/** Keeps the visual editor's unsaved changes for `user` and file `version`; an empty list removes the draft. */
export function storeDraft(user: string, version: string, changes: ConfigChange[]): void {
  write(VISUAL_KEY, changes.length > 0 ? { user, version, changes } : null);
}

/** True when a visual draft exists for `user` that was typed against a different version of the file. */
export function hasStaleDraft(user: string, version: string): boolean {
  const stored = read(VISUAL_KEY);
  return !!stored && stored.user === user && Array.isArray(stored.changes) && stored.version !== version;
}

/** The YAML tab's unsaved text for `user`, only if it was typed against file `version`; else null. */
export function loadYamlDraft(user: string, version: string): string | null {
  const stored = read(YAML_KEY);
  if (!stored || stored.user !== user || stored.version !== version) return null;
  return typeof stored.text === 'string' ? stored.text : null;
}

/** Keeps the YAML tab's unsaved text for `user` and file `version`; null removes it. */
export function storeYamlDraft(user: string, version: string, text: string | null): void {
  write(YAML_KEY, text === null ? null : { user, version, text });
}

/** True when a YAML draft exists for `user` that was typed against a different version of the file. */
export function hasStaleYamlDraft(user: string, version: string): boolean {
  const stored = read(YAML_KEY);
  return !!stored && stored.user === user && typeof stored.text === 'string' && stored.version !== version;
}

/** Removes both drafts: the owner discarded them, or saved. */
export function clearDrafts(): void {
  write(VISUAL_KEY, null);
  write(YAML_KEY, null);
}
