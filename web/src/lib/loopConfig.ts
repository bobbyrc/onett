import type { ConfigChange, ConfigDocument, SchemaNode } from '../types';

export function builtInLoopDefaults(node: SchemaNode | undefined): { enabled: boolean; every: string } {
  const enabled = node?.fields?.find((field) => field.key === 'enabled')?.default;
  const every = node?.fields?.find((field) => field.key === 'every')?.default;
  return {
    enabled: typeof enabled === 'boolean' ? enabled : false,
    every: typeof every === 'string' ? every : '5m',
  };
}

export function loopEnabledChoice(value: unknown): 'default' | 'on' | 'off' | 'reference' {
  if (value === true) return 'on';
  if (value === false) return 'off';
  if (typeof value === 'string') {
    switch (value.trim().toLowerCase()) {
      case 'true': case 'yes': case 'y': case 'on': return 'on';
      case 'false': case 'no': case 'n': case 'off': return 'off';
      default: return value.trim() ? 'reference' : 'default';
    }
  }
  return 'default';
}

export function validLoopDuration(value: string): boolean {
  if (value.startsWith('+')) value = value.slice(1);
  const term = /((?:\d+(?:\.\d*)?|\.\d+))(ns|us|µs|μs|ms|s|m|h)/gy;
  const units: Record<string, bigint> = {
    ns: 1n,
    us: 1_000n,
    µs: 1_000n,
    μs: 1_000n,
    ms: 1_000_000n,
    s: 1_000_000_000n,
    m: 60_000_000_000n,
    h: 3_600_000_000_000n,
  };
  let total = 0n;
  let offset = 0;
  while (offset < value.length) {
    term.lastIndex = offset;
    const match = term.exec(value);
    if (!match) return false;
    const [whole = '0', fraction = ''] = match[1].split('.');
    const scale = 10n ** BigInt(fraction.length);
    const amount = BigInt(whole) * scale + BigInt(fraction || '0');
    total += amount * units[match[2]] / scale;
    if (total > 9_223_372_036_854_775_807n) return false;
    offset = term.lastIndex;
  }
  return total > 0n;
}

export function loopSchema(document: ConfigDocument): SchemaNode[] {
  const loops = document.schema.fields?.find((node) => node.key === 'loops');
  return (loops?.fields ?? []).filter((node) => node.key !== 'triggers');
}

export function loopChanges(
  document: ConfigDocument,
  loop: string,
  values: { enabled?: boolean | null; every?: string | null },
  project?: string,
): ConfigChange[] {
  const prefix = project ? ['projects', project, 'loops', loop] : ['loops', loop];
  if (project) {
    // Patch only the fields the owner changed. Replacing the whole mapping can round numeric
    // values or discard comments in unrelated settings; the API refuses unsafe alias/merge edits.
    const changes: ConfigChange[] = [];
    for (const [key, value] of Object.entries(values) as Array<[string, boolean | string | null]>) {
      const current = projectLoopValue(document, project, loop, key);
      if (value === null) {
        if (current !== undefined && current !== null) changes.push({ op: 'delete', path: [...prefix, key] });
      } else if (key === 'enabled' && typeof value === 'boolean' && loopEnabledChoice(current) === (value ? 'on' : 'off')) {
        continue;
      } else if (current !== value) {
        changes.push({ op: 'set', path: [...prefix, key], value });
      }
    }
    return changes;
  }

  const changes: ConfigChange[] = [];
  for (const [key, value] of Object.entries(values) as Array<[string, boolean | string | null]>) {
    const path = [...prefix, key];
    const current = factoryLoopValue(document, loop, key);
    if (value === null) {
      if (current !== undefined) changes.push({ op: 'delete', path });
    } else if (key === 'enabled' && typeof value === 'boolean' && loopEnabledChoice(current) === (value ? 'on' : 'off')) {
      continue;
    } else if (current !== value) {
      changes.push({ op: 'set', path, value });
    }
  }
  return changes;
}

export function projectLoopValue(document: ConfigDocument, project: string, loop: string, key: string): unknown {
  const value = getEffectiveAt(document.document, ['projects', project, 'loops', loop]);
  if (!isMapping(value)) return undefined;
  return materializeMapping(value)[key];
}

export function factoryLoopValue(document: ConfigDocument, loop: string, key: string): unknown {
  const value = getEffectiveAt(document.document, ['loops', loop]);
  if (!isMapping(value)) return undefined;
  return materializeMapping(value)[key];
}

export function factoryLoopUsesMerge(document: ConfigDocument, loop: string): boolean {
  return pathUsesMerge(document.document, ['loops', loop]);
}

export function projectLoopUsesMerge(document: ConfigDocument, project: string, loop: string): boolean {
  return pathUsesMerge(document.document, ['projects', project, 'loops', loop]);
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function materializeMapping(value: Record<string, unknown>): Record<string, unknown> {
  const merged = value['<<'];
  const sources = Array.isArray(merged) ? merged : [merged];
  const result: Record<string, unknown> = {};
  // YAML sequences of merge sources give earlier mappings precedence.
  for (const source of sources.slice().reverse()) {
    if (isMapping(source)) Object.assign(result, materializeMapping(source));
  }
  for (const [key, item] of Object.entries(value)) {
    if (key !== '<<') result[key] = item;
  }
  return result;
}

function getEffectiveAt(value: unknown, path: string[]): unknown {
  let current = value;
  for (const segment of path) {
    if (!isMapping(current)) return undefined;
    current = materializeMapping(current)[segment];
  }
  return current;
}

function pathUsesMerge(value: unknown, path: string[]): boolean {
  let current = value;
  for (const segment of path) {
    if (!isMapping(current)) return false;
    if (Object.prototype.hasOwnProperty.call(current, '<<')) return true;
    current = materializeMapping(current)[segment];
  }
  return isMapping(current) && hasMerge(current);
}

function hasMerge(value: Record<string, unknown>): boolean {
  if (Object.prototype.hasOwnProperty.call(value, '<<')) return true;
  return Object.values(value).some((item) => isMapping(item) && hasMerge(item));
}
