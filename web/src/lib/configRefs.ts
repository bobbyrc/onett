// Settings of the config that name another entry: an agent's harness, a route's agent, a
// project's policy. The Config editor offers the names that exist in the document being edited
// (unsaved edits included), so a harness added a moment ago is already a choice.
import type { AgentView, SchemaNode } from '../types';
import { getAt, type Path } from './configDoc';

export type RefKind = NonNullable<SchemaNode['ref']>;

export interface RefOption {
  value: string;
  /** What the dropdown shows: the name, with "(removed)" for a disabled agent. */
  label: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The keys of the map at `path` in the draft, each with whether its entry says `disabled: true`. */
function entries(draft: unknown, path: Path): Map<string, boolean> {
  const node = getAt(draft, path);
  const out = new Map<string, boolean>();
  if (!isRecord(node)) return out;
  for (const [name, entry] of Object.entries(node)) out.set(name, isRecord(entry) && entry.disabled === true);
  return out;
}

/**
 * The names a `ref` setting at `path` may take, sorted. Agents also include the built-in agents
 * the file does not write, and a project's own agents when the setting is under that project.
 * A disabled agent is listed but marked "(removed)", since routing to it is refused.
 */
export function refOptions(ref: RefKind, draft: unknown, path: Path, builtin: AgentView[] = []): RefOption[] {
  const names = new Map<string, boolean>();
  if (ref === 'agents') {
    for (const a of builtin) names.set(a.name, a.disabled);
    for (const [name, off] of entries(draft, ['agents'])) names.set(name, off);
    if (path[0] === 'projects' && path.length > 1) {
      for (const [name, off] of entries(draft, ['projects', path[1], 'agents'])) names.set(name, off);
    }
  } else {
    for (const name of entries(draft, [ref]).keys()) names.set(name, false);
  }
  return [...names]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, removed]) => ({ value, label: removed ? `${value} (removed)` : value }));
}

/** True when `value` is set and is not one of the options. */
export function isUndefinedRef(options: RefOption[], value: unknown): value is string {
  return typeof value === 'string' && value !== '' && !options.some((o) => o.value === value);
}

/** What each harness type is called, so the type dropdown says more than a key. */
const HARNESS_TYPE_LABELS: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  agy: 'Antigravity',
  exec: 'Custom command',
};

/** "Claude Code (claude-code)": a harness type with its name; an unlabelled type shows as is. */
export function harnessTypeLabel(type: string): string {
  const label = HARNESS_TYPE_LABELS[type];
  return label ? `${label} (${type})` : type;
}

/** True when `path` is the `type` of a harnesses entry. */
export function isHarnessTypePath(path: Path): boolean {
  return path.length === 3 && path[0] === 'harnesses' && path[2] === 'type';
}

/** The settings of an agent that are written in its harness's words. */
export const HARNESS_WORDS = ['model', 'effort', 'permission_mode'] as const;
export type HarnessWord = (typeof HARNESS_WORDS)[number];

/**
 * The agent entry a harness-worded setting at `path` belongs to ([agents, name] or
 * [projects, p, agents, name]), or undefined when `path` is not such a setting.
 */
export function agentEntryOf(path: Path): Path | undefined {
  const key = path[path.length - 1];
  if (!(HARNESS_WORDS as readonly string[]).includes(key)) return undefined;
  const entry = path.slice(0, -1);
  const global = entry.length === 2 && entry[0] === 'agents';
  const project = entry.length === 4 && entry[0] === 'projects' && entry[2] === 'agents';
  return global || project ? entry : undefined;
}

/**
 * The harness type an agent entry runs on, read from the draft: the entry's own harness, else
 * (for a project's override) the global agent of the same name, else the built-in agent's. Undefined
 * when the harness is not defined, in which case the settings fall back to text boxes.
 */
export function agentHarnessType(draft: unknown, entry: Path, builtin: AgentView[] = []): string | undefined {
  const name = entry[entry.length - 1];
  const named = (path: Path): string | undefined => {
    const v = getAt(draft, [...path, 'harness']);
    return typeof v === 'string' && v !== '' ? v : undefined;
  };
  const harness =
    named(entry) ?? (entry[0] === 'projects' ? named(['agents', name]) : undefined) ?? builtin.find((a) => a.name === name)?.harness;
  if (!harness) return undefined;
  const type = getAt(draft, ['harnesses', harness, 'type']);
  return typeof type === 'string' ? type : undefined;
}
