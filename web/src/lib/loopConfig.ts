import type { ConfigChange, ConfigDocument, SchemaNode } from '../types';
import { getAt } from './configDoc';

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
  const changes: ConfigChange[] = [];
  for (const [key, value] of Object.entries(values) as Array<[string, boolean | string | null]>) {
    const path = [...prefix, key];
    const current = getAt(document.document, path);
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
  return getAt(document.document, ['projects', project, 'loops', loop, key]);
}
