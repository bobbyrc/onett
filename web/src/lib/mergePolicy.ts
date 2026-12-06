export type BuiltinPolicy = 'default' | 'supervised';

export interface MergePolicyChoice {
  name: string;
  label: string;
  summary: string;
  custom: boolean;
}

const BUILT_INS: Record<BuiltinPolicy, Omit<MergePolicyChoice, 'name' | 'custom'>> = {
  default: {
    label: 'All risk levels can merge automatically',
    summary: 'Merges wait for required review and CI.',
  },
  supervised: {
    label: 'Small changes merge on their own',
    summary: 'Low-risk changes can merge automatically. Medium- and high-risk changes wait for your approval. Automatic merges still need required review and CI.',
  },
};

/** Resolve a project's effective policy against the editable policies map. */
export function resolveMergePolicy(
  projectPolicy: unknown,
  policies: Record<string, unknown> = {},
): MergePolicyChoice {
  const name = typeof projectPolicy === 'string' && projectPolicy ? projectPolicy : 'default';
  const custom = Object.hasOwn(policies, name);
  if (!custom && (name === 'default' || name === 'supervised')) {
    return { name, ...BUILT_INS[name], custom: false };
  }
  return {
    name,
    label: `${name} · Custom policy`,
    summary: `Review its risk gates in Policies.${name === 'default' ? ' Used when no project policy is set.' : ''} Automatic merges still need required review and CI.`,
    custom: true,
  };
}

/** Configured names are preserved, while built-ins are offered only when not overridden. */
export function mergePolicyChoices(policies: Record<string, unknown> = {}): MergePolicyChoice[] {
  const names = Object.keys(policies);
  const choices = names.map((name) => resolveMergePolicy(name, policies));
  for (const name of ['default', 'supervised'] as const) {
    if (!Object.hasOwn(policies, name)) choices.push(resolveMergePolicy(name, policies));
  }
  return choices;
}
