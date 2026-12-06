import { describe, expect, it } from 'vitest';
import { mergePolicyChoices, resolveMergePolicy } from './mergePolicy';

describe('merge policy summaries', () => {
  it('inherits the built-in default when no project policy is set', () => {
    expect(resolveMergePolicy(undefined)).toMatchObject({
      name: 'default',
      label: 'All risk levels can merge automatically',
      summary: 'Merges wait for required review and CI.',
      custom: false,
    });
  });

  it('describes the built-in supervised policy and its review and CI requirements', () => {
    const policy = resolveMergePolicy('supervised');
    expect(policy.label).toBe('Small changes merge on their own');
    expect(policy.summary).toContain('Medium- and high-risk changes wait for your approval.');
    expect(policy.summary).toContain('Automatic merges still need required review and CI.');
  });

  it('treats configured built-in names as custom and preserves their gates for review', () => {
    const policy = resolveMergePolicy('supervised', { supervised: { gates: { high: { merge: true } } } });
    expect(policy.label).toBe('supervised · Custom policy');
    expect(policy.summary).toContain('Review its risk gates in Policies.');
    expect(policy.summary).toContain('Automatic merges still need required review and CI.');
    expect(policy.summary).not.toContain('Low-risk changes can merge');
  });

  it('keeps an inherited configured default custom until that entry is removed', () => {
    expect(resolveMergePolicy(undefined, { default: { gates: { high: { merge: false } } } }).label)
      .toBe('default · Custom policy');
    expect(resolveMergePolicy(undefined, {}).label).toBe('All risk levels can merge automatically');
  });

  it('offers built-ins only when their names are not configured', () => {
    expect(mergePolicyChoices({ default: {}, custom: {} }).map((choice) => choice.name)).toEqual(['default', 'custom', 'supervised']);
    expect(mergePolicyChoices({ default: {} })[0].label).toBe('default · Custom policy');
  });
});
