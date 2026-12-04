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

export function validLoopDuration(value: string): boolean {
  return /^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/.test(value) && /[1-9]/.test(value);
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
    } else if (current !== value) {
      changes.push({ op: 'set', path, value });
    }
  }
  return changes;
}

export function projectLoopValue(document: ConfigDocument, project: string, loop: string, key: string): unknown {
  return getAt(document.document, ['projects', project, 'loops', loop, key]);
}
