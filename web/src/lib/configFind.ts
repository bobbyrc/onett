// The Config editor's "Find a setting" search: which of the settings the editor draws match what
// was typed. Pure, so it is tested without a browser. It looks at names, help text and paths
// only, never at values, because a value can be a secret's variable name or a token typed by mistake.
import type { SchemaNode } from '../types';
import { activeVariant, dotted, getAt, humanizeKey, type Path } from './configDoc';
import { showHarnessField } from './harnessSections';

/** One thing the editor draws that a search can match: a setting's row, or the heading of a block of settings. */
export interface SettingRow {
  path: Path;
  node: SchemaNode;
}

const SCALARS = ['string', 'int', 'float', 'bool', 'duration'];

/** The fields of a project that the Projects group draws, in the order its subsections draw them. */
const PROJECT_FIELDS = [
  'repo', 'default_branch', 'policy', 'instructions', 'paused', 'setup', 'checks', 'env',
  'deploy', 'observe', 'intake', 'agents', 'routing', 'loops', 'path',
];

/**
 * Every row and block heading the editor draws for `node` at `path`, given the document it is drawing.
 * Sections give their fields; maps and lists give one set per entry that exists in `document`; a variant
 * gives the fields of the variant its discriminator selects.
 */
export function settingRows(node: SchemaNode, path: Path, document: unknown): SettingRow[] {
  return rowsOf(node, path, document, false);
}

// Mirrors NodeEditor in components/config/ConfigSection.tsx: keep the two in step.
function rowsOf(node: SchemaNode, path: Path, document: unknown, nested: boolean): SettingRow[] {
  switch (node.type) {
    case 'section':
      return [{ path, node }, ...fieldRows(node.fields ?? [], path, document, nested)];
    case 'map':
      return mapRows(node, path, document);
    case 'list':
      return listRows(node, path, document);
    case 'variant': {
      const active = activeVariant(node, document, path.slice(0, -1));
      // Without a known type the editor falls back to one raw JSON row.
      if (!active) return [{ path, node }];
      return [{ path, node }, ...fieldRows(active.fields ?? [], path, document, true)];
    }
    default:
      return [{ path, node }];
  }
}

/** A section's fields: the top-level block draws them all; a nested one hides harness sections that do not apply. */
function fieldRows(fields: SchemaNode[], path: Path, document: unknown, nested: boolean): SettingRow[] {
  return fields
    .filter((field) => !nested || showHarnessField(path, field.key, document))
    .flatMap((field) => rowsOf(field, [...path, field.key], document, true));
}

function mapRows(node: SchemaNode, path: Path, document: unknown): SettingRow[] {
  const item: SchemaNode = node.item ?? { key: node.key, type: 'any' };
  const value = getAt(document, path);
  const names = value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
  const head: SettingRow = { path, node };
  // Scalars are drawn as one table with no row of their own per entry.
  if (SCALARS.includes(item.type)) return [head];
  if (path.length === 1 && path[0] === 'projects' && item.type === 'section') {
    const fields = item.fields ?? [];
    return [head, ...names.flatMap((name) =>
      PROJECT_FIELDS.flatMap((key) => {
        const field = fields.find((candidate) => candidate.key === key);
        if (!field) return [];
        if (key !== 'loops') return rowsOf(field, [...path, name, key], document, true);
        // The editor draws no heading for loop overrides, only the loops this project overrides.
        const set = getAt(document, [...path, name, 'loops']);
        return (field.fields ?? [])
          .filter((loop) => set !== null && typeof set === 'object' && Object.hasOwn(set, loop.key))
          .flatMap((loop) => rowsOf(loop, [...path, name, 'loops', loop.key], document, true));
      }))];
  }
  return [head, ...names.flatMap((name) => entryRows(item, [...path, name], document))];
}

function listRows(node: SchemaNode, path: Path, document: unknown): SettingRow[] {
  const item: SchemaNode = node.item ?? { key: node.key, type: 'any' };
  const value = getAt(document, path);
  const items = Array.isArray(value) ? value : [];
  const head: SettingRow = { path, node };
  if (SCALARS.includes(item.type)) return [head];
  return [head, ...items.flatMap((_, index) => entryRows(item, [...path, String(index)], document))];
}

/** One map entry or list element: a section's fields, or the item itself (a row's name comes from its path). */
function entryRows(item: SchemaNode, path: Path, document: unknown): SettingRow[] {
  if (item.type === 'section') return fieldRows(item.fields ?? [], path, document, true);
  return rowsOf(item, path, document, true);
}

/** The words of a search, lower-cased; empty when the box is empty or only spaces. */
export function findTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** True when every term appears in the setting's name, its help text or its config path. Values are never looked at. */
export function rowMatches(row: SettingRow, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const text = `${humanizeKey(row.path[row.path.length - 1] ?? '')} ${row.node.help ?? ''} ${dotted(row.path)}`.toLowerCase();
  return terms.every((term) => text.includes(term));
}

/** The dotted paths of the rows under the given sections that match; empty when there are no terms. */
export function foundPaths(sections: SettingRow[], document: unknown, terms: string[]): Set<string> {
  const found = new Set<string>();
  if (terms.length === 0) return found;
  for (const section of sections) {
    for (const row of settingRows(section.node, section.path, document)) {
      if (rowMatches(row, terms)) found.add(dotted(row.path));
    }
  }
  return found;
}
