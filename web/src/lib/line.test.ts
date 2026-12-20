import { describe, expect, it } from 'vitest';
import type { Deployment, Task } from '../types';
import { captionFor, doneToday, layoutTrack, placeTasks, shippedToday, stageCounts, stageIndex, TRACK, type LineToken } from './line';

const T = '2026-11-05T09:00:00Z';

const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 't1',
    project: 'onett',
    kind: 'feature',
    title: 'Add a thing',
    body: '',
    role: 'engineer',
    status: 'queued',
    priority: 0,
    source: 'owner',
    attempts: 0,
    max_attempts: 3,
    created_at: T,
    updated_at: T,
    ...over,
  }) as Task;

const deploy = (over: Partial<Deployment> = {}): Deployment =>
  ({ id: 'd1', project: 'onett', task_id: 't1', ref: 'abc', provider_id: 'p', state: 'deploying', started_at: T, updated_at: T, ...over }) as Deployment;

const token = (over: Partial<LineToken> = {}): LineToken => ({
  id: 'x',
  title: 'x',
  project: 'onett',
  stage: 'run',
  state: 'moving',
  tone: 'info',
  words: 'Agent running',
  since: T,
  ...over,
});

// One task's token, placed from its status.
const one = (over: Partial<Task>, deployments: Deployment[] = []) => placeTasks([task(over)], deployments)[0];

describe('placeTasks: the placement table', () => {
  it('places queued work at the queued stage as muted', () => {
    expect(one({ status: 'queued' })).toMatchObject({ stage: 'queued', state: 'queued', tone: 'muted', words: 'Queued' });
  });

  it('places a running task at the run stage', () => {
    expect(one({ status: 'running' })).toMatchObject({ stage: 'run', state: 'moving', tone: 'info', words: 'Agent running' });
  });

  it('places a review task with no PR number at the PR stage', () => {
    expect(one({ status: 'review' })).toMatchObject({ stage: 'pr', state: 'moving', tone: 'info', words: 'Opening the pull request' });
  });

  it('places a review task with a reviewer still going at the review stage', () => {
    const parent = task({ id: 'p', status: 'review', pr_number: 7 });
    const reviewer = task({ id: 'r', kind: 'review', parent_id: 'p', status: 'running' });
    const [token] = placeTasks([parent, reviewer], []);
    expect(token).toMatchObject({ stage: 'review', state: 'moving', tone: 'review', words: 'In review', pr: 7 });
  });

  it('places a review task with no reviewer at the CI stage', () => {
    expect(one({ status: 'review', pr_number: 7 })).toMatchObject({ stage: 'ci', state: 'moving', tone: 'info', words: 'Waiting for checks' });
  });

  it('counts a finished reviewer from before the last push as not in review', () => {
    const parent = task({ id: 'p', status: 'review', pr_number: 7, pushed_at: '2026-11-05T10:00:00Z' });
    const old = task({ id: 'r', kind: 'review', parent_id: 'p', status: 'done', created_at: '2026-11-05T09:00:00Z' });
    const [token] = placeTasks([parent, old], []);
    expect(token).toMatchObject({ stage: 'ci', words: 'Waiting for checks' });
  });

  it('places a task awaiting approval at the merge stage, waiting', () => {
    expect(one({ status: 'awaiting_approval' })).toMatchObject({ stage: 'merge', state: 'waiting', tone: 'accent', words: 'Waiting for your approval' });
  });

  it('places a merged task at the deploy stage', () => {
    expect(one({ status: 'merged' })).toMatchObject({ stage: 'deploy', state: 'moving', tone: 'info', words: 'Merged, waiting to deploy' });
  });

  it('places a deploying task at the health stage when its deployment is verifying', () => {
    expect(one({ status: 'deploying' }, [deploy({ state: 'verifying' })])).toMatchObject({ stage: 'health', words: 'Health check' });
  });

  it('places a deploying task at the deploy stage otherwise', () => {
    expect(one({ status: 'deploying' }, [deploy({ state: 'deploying' })])).toMatchObject({ stage: 'deploy', words: 'Deploying' });
  });

  it('places a done task at the done stage as ok', () => {
    expect(one({ status: 'done' })).toMatchObject({ stage: 'done', state: 'done', tone: 'ok', words: 'Shipped' });
  });

  it('drops cancelled and failed tasks and reviewer children', () => {
    const tokens = placeTasks(
      [task({ id: 'a', status: 'cancelled' }), task({ id: 'b', status: 'failed' }), task({ id: 'c', kind: 'review', parent_id: 'z', status: 'running' })],
      [],
    );
    expect(tokens).toEqual([]);
  });

  it('keeps the input order', () => {
    const tokens = placeTasks([task({ id: 'b' }), task({ id: 'a' })], []);
    expect(tokens.map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('sets since from blocked_at for a blocked task, and from updated_at otherwise', () => {
    const blocked = one({ status: 'blocked', blocked_at: '2026-11-05T08:00:00Z', updated_at: '2026-11-05T09:30:00Z' });
    expect(blocked.since).toBe('2026-11-05T08:00:00Z');
    expect(one({ status: 'queued', updated_at: '2026-11-05T09:30:00Z' }).since).toBe('2026-11-05T09:30:00Z');
  });
});

describe('placeTasks: blocked tasks by reason', () => {
  const blockedWith = (reason: string, deployments: Deployment[] = []) => one({ status: 'blocked', blocked_reason: reason }, deployments);

  it.each([
    ['merge failed: conflicts', 'merge'],
    ['review found a problem', 'review'],
    ['no CI checks ran', 'ci'],
    ['in review without a PR', 'pr'],
    ['the agent could not start', 'run'],
  ])('puts "%s" at the %s stage, blocked', (reason, stage) => {
    expect(blockedWith(reason)).toMatchObject({ stage, state: 'blocked', tone: 'danger', words: 'Blocked' });
  });

  it('matches the prefixes without regard to case and surrounding spaces', () => {
    expect(blockedWith('  MERGE FAILED: x ')).toMatchObject({ stage: 'merge' });
  });

  it('says a release failure is rolled back when the reason says so', () => {
    expect(blockedWith('release failed: health check failed; rolled back to a1b2c3d')).toMatchObject({
      stage: 'deploy',
      state: 'rolledback',
      tone: 'danger',
      words: 'Rolled back',
      failedAt: 'deploy',
    });
  });

  it('says a release failure is not rolled back when the reason does not say so', () => {
    expect(blockedWith('release failed: build error')).toMatchObject({ state: 'rolledback', words: 'Release failed', failedAt: 'deploy' });
  });

  it('marks the release as failed at health when its deployment is verifying', () => {
    expect(blockedWith('release failed: 502', [deploy({ verifying_since: T })])).toMatchObject({ failedAt: 'health' });
  });
});

describe('deployOf: the newest deployment decides', () => {
  it('uses the deployment that started last', () => {
    const older = deploy({ id: 'old', state: 'verifying', started_at: '2026-11-05T08:00:00Z' });
    const newer = deploy({ id: 'new', state: 'deploying', started_at: '2026-11-05T10:00:00Z' });
    expect(one({ status: 'deploying' }, [newer, older])).toMatchObject({ stage: 'deploy' });
  });

  it('treats an unparsable start time as the oldest', () => {
    const broken = deploy({ id: 'bad', state: 'verifying', started_at: 'soon' });
    const good = deploy({ id: 'ok', state: 'deploying', started_at: '2026-11-05T08:00:00Z' });
    expect(one({ status: 'deploying' }, [broken, good])).toMatchObject({ stage: 'deploy' });
  });
});

describe('stageCounts', () => {
  it('always gives nine entries in stage order', () => {
    const counts = stageCounts([]);
    expect(counts.map((c) => c.key)).toEqual(['queued', 'run', 'pr', 'ci', 'review', 'merge', 'deploy', 'health', 'done']);
    expect(counts.every((c) => c.tone === 'muted' && c.count === 0)).toBe(true);
  });

  it('counts waiting, stopped and moving tokens at their stage', () => {
    const counts = stageCounts([
      token({ id: 'a', stage: 'merge', state: 'waiting', tone: 'accent' }),
      token({ id: 'b', stage: 'merge', state: 'blocked', tone: 'danger', words: 'Blocked' }),
      token({ id: 'c', stage: 'merge', state: 'moving' }),
    ]);
    const merge = counts[stageIndex('merge')];
    expect(merge).toMatchObject({ count: 3, waiting: 1, stopped: 1, moving: 1, tone: 'danger' });
    expect(merge.hold).toEqual({ text: 'Blocked', tone: 'danger' });
  });

  it('holds "Needs your approval" when only waiting tokens are there', () => {
    const merge = stageCounts([token({ stage: 'merge', state: 'waiting' })])[stageIndex('merge')];
    expect(merge).toMatchObject({ tone: 'accent', hold: { text: 'Needs your approval', tone: 'accent' } });
  });

  it('holds the rollback words when every stopped token there is rolled back', () => {
    const deploy = stageCounts([token({ stage: 'deploy', state: 'rolledback', words: 'Release failed', failedAt: 'deploy' })])[stageIndex('deploy')];
    expect(deploy.hold).toEqual({ text: 'Release failed', tone: 'danger' });
  });

  it('says "Rolled back" when a rolled back token is with a plain release failure', () => {
    const deploy = stageCounts([
      token({ id: 'a', stage: 'deploy', state: 'rolledback', words: 'Release failed', failedAt: 'deploy' }),
      token({ id: 'b', stage: 'deploy', state: 'rolledback', words: 'Rolled back', failedAt: 'deploy' }),
    ])[stageIndex('deploy')];
    expect(deploy.hold).toEqual({ text: 'Rolled back', tone: 'danger' });
  });

  it('holds "Health check failed" on the health stage, whatever the stage of the token', () => {
    const counts = stageCounts([token({ stage: 'deploy', state: 'rolledback', words: 'Rolled back', failedAt: 'health' })]);
    const health = counts[stageIndex('health')];
    expect(health).toMatchObject({ count: 0, tone: 'danger', hold: { text: 'Health check failed', tone: 'danger' } });
  });
});

describe('captionFor', () => {
  const at = (stage: LineToken['stage'], state: LineToken['state'], words = 'x') => token({ stage, state, words });

  it('says New task for a new queued task only', () => {
    expect(captionFor(undefined, at('queued', 'queued'))).toEqual({ stage: 'queued', text: 'New task', tone: 'muted' });
    expect(captionFor(undefined, at('run', 'moving'))).toBeNull();
  });

  it('says a rollback at deploy with the token words', () => {
    expect(captionFor(at('deploy', 'moving'), at('deploy', 'rolledback', 'Rolled back'))).toEqual({ stage: 'deploy', text: 'Rolled back', tone: 'danger' });
  });

  it('says Blocked at the stage the task is in', () => {
    expect(captionFor(at('ci', 'moving'), at('ci', 'blocked'))).toEqual({ stage: 'ci', text: 'Blocked', tone: 'danger' });
  });

  it('says Needs your approval at merge', () => {
    expect(captionFor(at('review', 'moving'), at('merge', 'waiting'))).toEqual({ stage: 'merge', text: 'Needs your approval', tone: 'accent' });
  });

  it('says Approved when a waiting task moves past merge', () => {
    expect(captionFor(at('merge', 'waiting'), at('deploy', 'moving'))).toEqual({ stage: 'merge', text: 'Approved', tone: 'ok' });
  });

  it('says Retrying when a stopped task moves again', () => {
    expect(captionFor(at('ci', 'blocked'), at('ci', 'moving'))).toEqual({ stage: 'ci', text: 'Retrying', tone: 'info' });
  });

  it.each([
    ['run', 'run', 'Agent started', 'info'],
    ['pr', 'pr', 'PR opened', 'info'],
    ['ci', 'ci', 'Checks started', 'info'],
    ['review', 'review', 'Review started', 'info'],
    ['merge', 'merge', 'Merging', 'info'],
    ['deploy', 'merge', 'Merged', 'ok'],
    ['health', 'deploy', 'Released', 'info'],
    ['done', 'done', 'Shipped', 'ok'],
  ])('moving to %s says %s at %s', (to, stage, text, tone) => {
    expect(captionFor(at('queued', 'queued'), at(to as LineToken['stage'], 'moving'))).toEqual({ stage, text, tone });
  });

  it('says nothing for a move that goes backwards without a rollback', () => {
    expect(captionFor(at('ci', 'moving'), at('pr', 'moving'))).toBeNull();
  });

  it('says nothing for a move within the same stage', () => {
    expect(captionFor(at('ci', 'moving'), at('ci', 'moving'))).toBeNull();
  });
});

describe('layoutTrack', () => {
  it('gives an empty layout for no tokens', () => {
    expect(layoutTrack([])).toEqual({ lanes: [], placed: [], more: [], height: 0 });
  });

  it('stacks the tokens of every project under their stage, in one lane', () => {
    const layout = layoutTrack([token({ id: 'z', project: 'zeta' }), token({ id: 'a', project: 'alpha' })]);
    expect(layout.lanes).toHaveLength(1);
    expect(layout.lanes[0]).toMatchObject({ top: 0, height: TRACK.labelH + 2 * TRACK.pitch + TRACK.pad, count: 2 });
    expect(layout.placed.map((p) => p.y).sort((a, b) => a - b)).toEqual([TRACK.labelH, TRACK.labelH + TRACK.pitch]);
    expect(layout.height).toBe(layout.lanes[0].height);
  });

  it('places a token in its stage column and lane row', () => {
    const layout = layoutTrack([token({ id: 'a', stage: 'merge' })]);
    expect(layout.placed[0]).toMatchObject({ col: stageIndex('merge'), y: TRACK.labelH, hidden: false });
  });

  it('shows two of five in a cell, hides three in slot 2, and counts them in more', () => {
    const tokens = [1, 2, 3, 4, 5].map((n) => token({ id: `t${n}`, stage: 'run', state: 'moving', since: `2026-11-05T0${n}:00:00Z` }));
    const layout = layoutTrack(tokens);
    const slot2 = TRACK.labelH + 2 * TRACK.pitch;
    expect(layout.placed.map((p) => p.hidden)).toEqual([false, false, true, true, true]);
    expect(layout.placed.slice(2).every((p) => p.y === slot2)).toBe(true);
    expect(layout.more).toEqual([{ project: '', stage: 'run', col: stageIndex('run'), y: slot2, count: 3 }]);
    expect(layout.lanes[0].height).toBe(TRACK.labelH + TRACK.cap * TRACK.pitch + TRACK.pad);
  });

  it('orders a cell by state, then since, then id', () => {
    const tokens = [
      token({ id: 'q', stage: 'ci', state: 'queued', since: '2026-11-05T01:00:00Z' }),
      token({ id: 'm', stage: 'ci', state: 'moving', since: '2026-11-05T05:00:00Z' }),
      token({ id: 'b', stage: 'ci', state: 'blocked', since: '2026-11-05T09:00:00Z' }),
    ];
    const layout = layoutTrack(tokens);
    const ys = Object.fromEntries(layout.placed.map((p) => [p.token.id, p.y]));
    expect(ys.b).toBeLessThan(ys.m);
    expect(ys.m).toBeLessThan(ys.q);
  });

  it('puts an unparsable since last within its state', () => {
    const tokens = [token({ id: 'bad', since: 'soon' }), token({ id: 'ok', since: '2026-11-05T01:00:00Z' })];
    const layout = layoutTrack(tokens);
    const ys = Object.fromEntries(layout.placed.map((p) => [p.token.id, p.y]));
    expect(ys.ok).toBeLessThan(ys.bad);
  });
});

describe('shippedToday', () => {
  const now = new Date(2026, 10, 5, 15, 0).getTime();
  const done = (id: string, updated: string) => task({ id, status: 'done', updated_at: updated });

  it('counts only tasks updated on the same local day', () => {
    const list = [done('a', new Date(2026, 10, 5, 9, 0).toISOString()), done('b', new Date(2026, 10, 4, 23, 0).toISOString())];
    expect(shippedToday(list, now, 50)).toEqual({ count: 1, capped: false });
  });

  it('is capped when the list is full and every entry is from today', () => {
    const list = [done('a', new Date(2026, 10, 5, 9, 0).toISOString()), done('b', new Date(2026, 10, 5, 10, 0).toISOString())];
    expect(shippedToday(list, now, 2)).toEqual({ count: 2, capped: true });
  });

  it('is not capped when the list is full but some are older', () => {
    const list = [done('a', new Date(2026, 10, 5, 9, 0).toISOString()), done('b', new Date(2026, 10, 4, 10, 0).toISOString())];
    expect(shippedToday(list, now, 2)).toEqual({ count: 1, capped: false });
  });
});

describe('doneToday', () => {
  it('keeps the done tasks of the same local day, in input order', () => {
    const now = new Date(2026, 10, 5, 15, 0).getTime();
    const today = (id: string, hour: number) => task({ id, status: 'done', updated_at: new Date(2026, 10, 5, hour, 0).toISOString() });
    const yesterday = task({ id: 'y', status: 'done', updated_at: new Date(2026, 10, 4, 23, 0).toISOString() });
    const list = [today('b', 10), yesterday, today('a', 9)];
    expect(doneToday(list, now).map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('leaves out the reviewer\'s child task', () => {
    const now = new Date(2026, 10, 5, 15, 0).getTime();
    const at = new Date(2026, 10, 5, 10, 0).toISOString();
    const list = [task({ id: 'f', status: 'done', updated_at: at }), task({ id: 'r', kind: 'review', status: 'done', updated_at: at })];
    expect(doneToday(list, now).map((t) => t.id)).toEqual(['f']);
    expect(shippedToday(list, now, 100).count).toBe(1);
  });
});
