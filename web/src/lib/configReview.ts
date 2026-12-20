// The save bar's Review list: each pending edit as "path: was -> will be", so the owner sees
// what a Save will write before pressing it.
import type { ConfigChange, SchemaNode } from '../types';
import { dotted, getAt } from './configDoc';
import { carriesSecret } from './configSecrets';

/** One pending edit in words: where, what it was, what it will be. */
export interface ReviewLine {
  path: string;
  from: string;
  to: string;
}

const MAX = 80;

/** A value in a few words for the review list: "not set", text as it is, a number, on/off, or compact JSON cut at 80 characters. */
export function showValue(value: unknown): string {
  if (value === undefined) return 'not set';
  if (typeof value === 'string') return value === '' ? '(empty)' : value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  const json = JSON.stringify(value) ?? String(value);
  return json.length > MAX ? `${json.slice(0, MAX)}…` : json;
}

/**
 * The pending changes as lines for the save bar's Review list, in the order they were made. With
 * the schema, a change that puts a pasted secret where a variable name belongs is not printed.
 */
export function reviewLines(saved: unknown, changes: ConfigChange[], schema?: SchemaNode): ReviewLine[] {
  return changes.map((change) => ({
    path: dotted(change.path),
    from: showValue(getAt(saved, change.path)),
    to: change.op === 'delete'
      ? 'removed'
      : schema && carriesSecret(schema, change)
        ? '(hidden: not a variable name)'
        : showValue(change.value),
  }));
}
