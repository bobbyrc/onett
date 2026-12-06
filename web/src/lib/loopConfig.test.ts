import { describe, expect, it } from 'vitest';
import type { ConfigDocument } from '../types';
import { factoryLoopUsesMerge, factoryLoopValue, loopChanges, loopEnabledChoice, loopSchema, projectLoopUsesMerge, projectLoopValue, validLoopDuration } from './loopConfig';

const document: ConfigDocument = {
  path: '', version: 'v1', document: {
    loops: { issue_intake: { enabled: true, every: '5m', label: 'onett' } },
    projects: { inherited: { loops: {} }, custom: { loops: { issue_intake: { enabled: true, every: '12m', label: 'special' } } } },
  },
  schema: { key: '', type: 'section', fields: [{ key: 'loops', type: 'section', fields: [{ key: 'issue_intake', type: 'section' }, { key: 'triggers', type: 'section' }] }] },
  default_routing: {},
};

describe('loopConfig', () => {
  it('only includes editable loop settings and omits the fixed Triggers row', () => {
    expect(loopSchema(document).map(({ key }) => key)).toEqual(['issue_intake']);
  });

  it('writes only changed factory enabled and interval values', () => {
    expect(loopChanges(document, 'issue_intake', { enabled: false, every: '10m' })).toEqual([
      { op: 'set', path: ['loops', 'issue_intake', 'enabled'], value: false },
      { op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' },
    ]);
  });

  it('reads YAML boolean spellings and preserves them on interval-only edits', () => {
    expect(loopEnabledChoice('n')).toBe('off');
    expect(loopEnabledChoice('N')).toBe('off');
    expect(loopEnabledChoice('y')).toBe('on');
    expect(loopEnabledChoice('Y')).toBe('on');
    const withYamlOff: ConfigDocument = {
      ...document,
      document: { loops: { issue_intake: { enabled: 'n', every: '12m' } } },
    };
    expect(loopChanges(withYamlOff, 'issue_intake', { every: '10m' })).toEqual([
      { op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' },
    ]);
  });

  it('distinguishes stored references from inherited defaults so owners can clear only Enabled', () => {
    const referenced: ConfigDocument = {
      ...document,
      document: { loops: { issue_intake: { enabled: '${ISSUE_INTAKE_ENABLED}', every: '12m' } } },
    };
    expect(loopEnabledChoice('${ISSUE_INTAKE_ENABLED}')).toBe('reference');
    expect(loopChanges(referenced, 'issue_intake', { every: '10m' })).toEqual([
      { op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' },
    ]);
    expect(loopChanges(referenced, 'issue_intake', { enabled: null })).toEqual([
      { op: 'delete', path: ['loops', 'issue_intake', 'enabled'] },
    ]);
    const projectReference: ConfigDocument = {
      ...referenced,
      document: { projects: { custom: { loops: { issue_intake: { enabled: '${PROJECT_ENABLED}', every: '12m' } } } } },
    };
    expect(loopEnabledChoice(projectLoopValue(projectReference, 'custom', 'issue_intake', 'enabled'))).toBe('reference');
    expect(loopChanges(projectReference, 'issue_intake', { enabled: null }, 'custom')).toEqual([
      { op: 'delete', path: ['projects', 'custom', 'loops', 'issue_intake', 'enabled'] },
    ]);
    expect(loopEnabledChoice(undefined)).toBe('default');
  });

  it('writes only one project and reset preserves unrelated loop settings', () => {
    expect(loopChanges(document, 'issue_intake', { enabled: null, every: null }, 'custom')).toEqual([
      { op: 'delete', path: ['projects', 'custom', 'loops', 'issue_intake', 'enabled'] },
      { op: 'delete', path: ['projects', 'custom', 'loops', 'issue_intake', 'every'] },
    ]);
    expect(projectLoopValue(document, 'custom', 'issue_intake', 'label')).toBe('special');
  });

  it('resolves project loop values supplied by YAML merge keys', () => {
    const merged: ConfigDocument = {
      ...document,
      document: {
        projects: {
          custom: {
            loops: {
              issue_intake: {
                '<<': { enabled: false, every: '30m' },
                enabled: true,
              },
            },
          },
        },
      },
    };
    expect(projectLoopValue(merged, 'custom', 'issue_intake', 'enabled')).toBe(true);
    expect(projectLoopValue(merged, 'custom', 'issue_intake', 'every')).toBe('30m');
    expect(loopChanges(merged, 'issue_intake', { enabled: null }, 'custom')).toEqual([
      { op: 'delete', path: ['projects', 'custom', 'loops', 'issue_intake', 'enabled'] },
    ]);

    const inheritedByMerge: ConfigDocument = {
      ...merged,
      document: {
        projects: {
          custom: { loops: { issue_intake: { '<<': { enabled: false, every: '30m', label: 'shared' } } } },
        },
      },
    };
    expect(projectLoopValue(inheritedByMerge, 'custom', 'issue_intake', 'enabled')).toBe(false);
    expect(loopChanges(inheritedByMerge, 'issue_intake', { enabled: null }, 'custom')).toEqual([
      { op: 'delete', path: ['projects', 'custom', 'loops', 'issue_intake', 'enabled'] },
    ]);

    const mergeSequence = {
      ...inheritedByMerge,
      document: {
        projects: {
          custom: {
            loops: {
              issue_intake: {
                '<<': [{ enabled: false, every: '5m' }, { enabled: true, every: '15m' }],
              },
            },
          },
        },
      },
    };
    expect(projectLoopValue(mergeSequence, 'custom', 'issue_intake', 'enabled')).toBe(false);
    expect(projectLoopValue(mergeSequence, 'custom', 'issue_intake', 'every')).toBe('5m');
  });

  it('resolves merged factory values and reports when the loop uses a merge', () => {
    const mergedFactory: ConfigDocument = {
      ...document,
      document: { loops: { issue_intake: { '<<': [{ enabled: false, every: '12m' }, { enabled: true, every: '30m' }] } } },
    };
    expect(factoryLoopValue(mergedFactory, 'issue_intake', 'enabled')).toBe(false);
    expect(factoryLoopValue(mergedFactory, 'issue_intake', 'every')).toBe('12m');
    expect(factoryLoopUsesMerge(mergedFactory, 'issue_intake')).toBe(true);
    expect(factoryLoopUsesMerge(document, 'issue_intake')).toBe(false);
  });

  it('resolves merges at factory and project ancestors and marks their edits unsafe', () => {
    const ancestorMerges: ConfigDocument = {
      ...document,
      document: {
        loops: {
          '<<': { issue_intake: { enabled: false, every: '12m' } },
        },
        projects: {
          shared: {
            '<<': { loops: { issue_intake: { enabled: true, every: '30m' } } },
          },
          custom: {
            loops: {
              '<<': { issue_intake: { enabled: false, every: '45m' } },
            },
          },
        },
      },
    };

    expect(factoryLoopValue(ancestorMerges, 'issue_intake', 'enabled')).toBe(false);
    expect(factoryLoopValue(ancestorMerges, 'issue_intake', 'every')).toBe('12m');
    expect(factoryLoopUsesMerge(ancestorMerges, 'issue_intake')).toBe(true);
    expect(projectLoopValue(ancestorMerges, 'shared', 'issue_intake', 'every')).toBe('30m');
    expect(projectLoopUsesMerge(ancestorMerges, 'shared', 'issue_intake')).toBe(true);
    expect(projectLoopValue(ancestorMerges, 'custom', 'issue_intake', 'enabled')).toBe(false);
    expect(projectLoopUsesMerge(ancestorMerges, 'custom', 'issue_intake')).toBe(true);
    expect(loopChanges(ancestorMerges, 'issue_intake', { every: '10m' })).toEqual([
      { op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' },
    ]);
    expect(loopChanges(ancestorMerges, 'issue_intake', { every: '10m' }, 'custom')).toEqual([
      { op: 'set', path: ['projects', 'custom', 'loops', 'issue_intake', 'every'], value: '10m' },
    ]);
  });

  it('updates only the edited field in nested merge-backed project loops', () => {
    const nestedMerge: ConfigDocument = {
      ...document,
      document: {
        projects: {
          custom: {
            loops: {
              issue_intake: {
                '<<': [
                  { '<<': { enabled: false, label: 'shared' }, every: '12m' },
                  { enabled: true, every: '30m', description: 'keep this too' },
                ],
              },
            },
          },
        },
      },
    };

    expect(projectLoopValue(nestedMerge, 'custom', 'issue_intake', 'enabled')).toBe(false);
    expect(projectLoopValue(nestedMerge, 'custom', 'issue_intake', 'label')).toBe('shared');
    expect(loopChanges(nestedMerge, 'issue_intake', { every: '10m' }, 'custom')).toEqual([
      { op: 'set', path: ['projects', 'custom', 'loops', 'issue_intake', 'every'], value: '10m' },
    ]);
  });

  it('accepts Go duration forms and rejects prose and zero', () => {
    expect(validLoopDuration('30s')).toBe(true);
    expect(validLoopDuration('1h30m')).toBe(true);
    expect(validLoopDuration('5 minutes')).toBe(false);
    expect(validLoopDuration('0s')).toBe(false);
  });

  it('matches Go duration nanosecond rounding', () => {
    expect(validLoopDuration('0.1ns')).toBe(false);
    expect(validLoopDuration('0.9ns')).toBe(false);
    expect(validLoopDuration('1ns')).toBe(true);
    expect(validLoopDuration('0.1ns1ns')).toBe(true);
    expect(validLoopDuration('.5h')).toBe(true);
    expect(validLoopDuration('+5m')).toBe(true);
    expect(validLoopDuration('1μs')).toBe(true);
    expect(validLoopDuration('1µs')).toBe(true);
    expect(validLoopDuration('-5m')).toBe(false);
  });
});
