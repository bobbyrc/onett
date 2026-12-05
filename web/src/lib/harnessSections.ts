// Which settings of a harness entry the Config editor shows. A harness has one section of
// options per provider (claude, codex, agy), and each is valid only on its own harness type: the
// server refuses the others (internal/config/validate.go). So an entry shows only the section of
// the type it has, the way a claude-code harness shows Claude's options and a codex one Codex's.
import { getAt, type Path } from './configDoc';

/** The harness type each provider section belongs to, keyed by the section's YAML key. */
export const PROVIDER_SECTION_TYPE: Readonly<Record<string, string>> = {
  claude: 'claude-code',
  codex: 'codex',
  agy: 'agy',
};

/** True when `path` is one entry of the top-level harnesses map, e.g. ["harnesses", "codex"]. */
export function isHarnessEntry(path: Path): boolean {
  return path.length === 2 && path[0] === 'harnesses';
}

/**
 * Whether the harness entry at `entry` shows its field `key`. Every field but a provider section
 * shows. A provider section shows on its own type, and on any other only while the file holds a
 * value there, so a mistake stays visible (with the server's problem) until the owner clears it.
 */
export function showHarnessField(entry: Path, key: string, draft: unknown): boolean {
  if (!isHarnessEntry(entry) || !Object.hasOwn(PROVIDER_SECTION_TYPE, key)) return true;
  if (getAt(draft, [...entry, 'type']) === PROVIDER_SECTION_TYPE[key]) return true;
  return getAt(draft, [...entry, key]) !== undefined;
}
