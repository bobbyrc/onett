// Settings that hold the NAME of an environment variable (`secret_env` in the schema) sometimes
// get the secret itself pasted in. The editor flags that, but the text must not be kept in the
// draft (session storage) or printed in the Review list. Pure, so it is tested without a browser.
import type { ConfigChange, SchemaNode } from '../types';
import { SECRET_NAME_RE } from './secrets';

/** The schema nodes a path can name; several when it goes through a variant, whose options differ by type. */
function nodesAt(root: SchemaNode, path: string[]): SchemaNode[] {
  let nodes = [root];
  for (const key of path) {
    nodes = nodes.flatMap((node) => childrenFor(node, key));
  }
  return nodes;
}

/** The nodes `key` can mean inside `node`: a section's field, a map or list's item, a field of any variant. */
function childrenFor(node: SchemaNode, key: string): SchemaNode[] {
  if (node.type === 'section') return (node.fields ?? []).filter((field) => field.key === key);
  if (node.type === 'map' || node.type === 'list') return node.item ? [node.item] : [];
  if (node.type === 'variant') {
    return Object.values(node.variants ?? {}).flatMap((variant) => (variant.fields ?? []).filter((field) => field.key === key));
  }
  return [];
}

/** True when `value`, read as `node`, holds text at a secret_env setting that is not a variable name. */
function holdsSecret(node: SchemaNode, value: unknown): boolean {
  if (node.secret_env) return typeof value === 'string' && value !== '' && !SECRET_NAME_RE.test(value);
  if (Array.isArray(value)) return node.type === 'list' && node.item !== undefined && value.some((element) => holdsSecret(node.item!, element));
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, inner]) => {
    const found = node.type === 'map' ? (node.item ? [node.item] : []) : childrenFor(node, key);
    return found.some((child) => holdsSecret(child, inner));
  });
}

/** True when `change` would put, in a setting that names a secret's variable, text that is not a valid variable name: most likely the secret itself, pasted by mistake. */
export function carriesSecret(schema: SchemaNode, change: ConfigChange): boolean {
  if (change.op !== 'set') return false;
  return nodesAt(schema, change.path).some((node) => holdsSecret(node, change.value));
}
