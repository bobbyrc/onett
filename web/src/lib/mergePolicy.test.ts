import { describe, expect, it } from 'vitest';
import { mergePolicyChoices, resolveMergePolicy } from './mergePolicy';

describe('merge policy summaries', () => {
  it('inherits the built-in default when no project policy is set', () => {
    expect(resolveMergePolicy(undefined).label).toBe('Everything merges on its own');
  });

  it('treats configured built-in names as custom and preserves their gates for review', () => {
    const policy = resolveMergePolicy('supervised', { supervised: { gates: {} } });
    expect(policy.label).toBe('supervised · Custom policy');
    expect(policy.summary).toContain('Review its gates');
    expect(policy.summary).toContain('required review and CI');
    expect(policy.summary).not.toContain('Low-risk changes can merge');
  });

  it('offers built-ins only when their names are not configured', () => {
    expect(mergePolicyChoices({ default: {}, custom: {} }).map((choice) => choice.name)).toEqual(['default', 'custom', 'supervised']);
    expect(mergePolicyChoices({ default: {} })[0].label).toBe('default · Custom policy');
  });
});
