import { describe, expect, it } from 'vitest';
import type { ProjectView, Run } from '../types';
import type { LineToken } from './line';
import { movingGroups } from './lanes';

const proj = (name: string): ProjectView => ({
  name,
  repo: '',
  path: '',
  default_branch: 'main',
  policy: 'default',
  deploy: null,
  observe: [],
  paused: false,
  paused_by: '',
  counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
});

const run = (id: string, project: string, taskId = ''): Run =>
  ({ id, project, task_id: taskId, role: 'engineer', status: 'running' }) as unknown as Run;

const token = (id: string, project: string, over: Partial<LineToken> = {}): LineToken => ({
  id,
  title: id,
  project,
  stage: 'review',
  state: 'moving',
  tone: 'review',
  words: 'In review',
  since: '2026-11-05T09:00:00Z',
  ...over,
});

describe('movingGroups', () => {
  it('sorts groups A to Z and folds an idle project into quiet', () => {
    const projects = [proj('zeta'), proj('idle'), proj('alpha')];
    const result = movingGroups(projects, [token('t1', 'zeta')], [run('r1', 'alpha')]);
    expect(result.groups.map((g) => g.name)).toEqual(['alpha', 'zeta']);
    expect(result.quiet.map((p) => p.name)).toEqual(['idle']);
  });

  it('groups a project with only queued work, and counts its queued tokens', () => {
    const result = movingGroups([proj('q')], [token('t1', 'q', { state: 'queued', stage: 'queued', words: 'Queued' }), token('t2', 'q', { state: 'queued', stage: 'queued' })], []);
    expect(result.quiet).toEqual([]);
    expect(result.groups[0]).toMatchObject({ name: 'q', tasks: [], queued: 2 });
  });

  it('leaves out a moving task at its run stage when a run shows it', () => {
    const atRun = token('t1', 'p', { stage: 'run', state: 'moving', words: 'Agent running' });
    const result = movingGroups([proj('p')], [atRun], [run('r1', 'p', 't1')]);
    expect(result.groups[0].tasks).toEqual([]);
    expect(result.groups[0].runs.map((r) => r.id)).toEqual(['r1']);
  });

  it('keeps a moving task that has no run row', () => {
    const inReview = token('t2', 'p');
    const result = movingGroups([proj('p')], [inReview], []);
    expect(result.groups[0].tasks.map((t) => t.id)).toEqual(['t2']);
  });

  it('does not list waiting or blocked tasks as moving', () => {
    const waiting = token('t3', 'p', { state: 'waiting', stage: 'merge', words: 'Waiting for your approval' });
    const blocked = token('t4', 'p', { state: 'blocked', stage: 'run', words: 'Blocked' });
    const result = movingGroups([proj('p')], [waiting, blocked], []);
    expect(result.quiet.map((p) => p.name)).toEqual(['p']);
    expect(result.groups).toEqual([]);
  });

  it('keeps a run with no configured project as loose and counts it', () => {
    const result = movingGroups([proj('p')], [], [run('chat', ''), run('mine', 'p')]);
    expect(result.loose.map((r) => r.id)).toEqual(['chat']);
    expect(result.count).toBe(2);
  });

  it('counts runs, moving tasks, queued work and loose runs together', () => {
    const tokens = [token('t1', 'a'), token('t2', 'a'), token('t3', 'b', { state: 'queued', stage: 'queued' })];
    const runs = [run('r1', 'a'), run('r2', 'b'), run('chat', 'gone')];
    const result = movingGroups([proj('a'), proj('b')], tokens, runs);
    // a: 1 run + 2 tasks; b: 1 run + 1 queued; loose: 1.
    expect(result.count).toBe(6);
  });

  it('gives an empty result for no projects and no runs', () => {
    expect(movingGroups([], [], [])).toEqual({ groups: [], quiet: [], loose: [], count: 0 });
  });

  it('does not change its arguments', () => {
    const projects = [proj('b'), proj('a')];
    const tokens = [token('t1', 'a')];
    const runs = [run('r', 'a')];
    const snapshot = JSON.stringify([projects, tokens, runs]);
    movingGroups(projects, tokens, runs);
    expect(JSON.stringify([projects, tokens, runs])).toBe(snapshot);
    expect(projects.map((p) => p.name)).toEqual(['b', 'a']);
  });
});
