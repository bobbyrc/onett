import { describe, expect, it } from 'vitest';
import type { Approval, Problem } from '../types';
import { headlineFor } from './headline';
import { buildNeeds } from './needs';
import { moodOf } from './useNeeds';

const approval = { id: 'a1', status: 'pending', task_id: 't1', title: 'Merge it', project: 'onett', created_at: '2026-11-05T01:00:00Z' } as unknown as Approval;
const problem = { key: 'p1', kind: 'failing_loops', project: 'onett', title: 'A loop fails', count: 1, since: '2026-11-05T01:00:00Z' } as unknown as Problem;
const TONE = { go: 'ok', warn: 'warn', bad: 'danger' } as const;

describe('moodOf', () => {
  it.each([
    ['nothing', [], [], 'go'],
    ['an approval', [], [approval], 'warn'],
    ['a problem that is not a blocked task', [problem], [], 'bad'],
    ['both', [problem], [approval], 'bad'],
  ] as const)('with %s the shell mood and the headline mark agree', (_name, problems, approvals, mood) => {
    const needs = buildNeeds([...problems], [...approvals]);
    expect(moodOf(needs)).toBe(mood);
    const headline = headlineFor({ projects: 1, owner: true, needs, moving: 0, paused: false, live: true, failed: false, unreachable: false } as Parameters<typeof headlineFor>[0]);
    expect(headline.tone).toBe(TONE[mood]);
  });
});
