// The line: where each task stands on its way from queue to shipped, as one row of nine stages.
// This file turns tasks and deployments into tokens (one per task that is still on the line), counts
// them per stage, words what just changed at a stage, and lays the opened track out. No React, no DOM.
import type { Deployment, Task } from '../types';
import type { Tone } from './status';
import { parseTime } from './time';

export type StageKey = 'queued' | 'run' | 'pr' | 'ci' | 'review' | 'merge' | 'deploy' | 'health' | 'done';
export interface Stage {
  key: StageKey;
  name: string;
  what: string;
}

export const STAGES: readonly Stage[] = [
  { key: 'queued', name: 'Queued', what: 'Waiting for a free agent' },
  { key: 'run', name: 'Agent run', what: 'An agent writes the change in its own copy' },
  { key: 'pr', name: 'PR', what: 'Onett commits, pushes and opens the pull request' },
  { key: 'ci', name: 'CI', what: "The project's checks run" },
  { key: 'review', name: 'Review', what: 'A reviewer agent reads the change' },
  { key: 'merge', name: 'Merge', what: 'Low risk merges by itself; risky waits for you' },
  { key: 'deploy', name: 'Deploy', what: 'The release goes out' },
  { key: 'health', name: 'Health check', what: 'Onett watches the release and rolls back if it fails' },
  { key: 'done', name: 'Shipped today', what: 'Merged, released and healthy' },
];

export function stageIndex(key: StageKey): number {
  return STAGES.findIndex((stage) => stage.key === key);
}

export type TokenState = 'queued' | 'moving' | 'waiting' | 'blocked' | 'rolledback' | 'done';

export interface LineToken {
  id: string;
  title: string;
  project: string;
  stage: StageKey;
  state: TokenState;
  tone: Tone;
  words: string;
  /** ISO time the task entered this state (blocked_at or updated_at). */
  since: string;
  pr?: number;
  failedAt?: 'deploy' | 'health';
}

// A time that does not parse, as milliseconds: `last` puts it after every real time, `first` before.
const millis = (value: string | undefined, unparsable: number): number => {
  const date = parseTime(value);
  return date ? date.getTime() : unparsable;
};

// A review child counts when it is still going, or was created at or after the last push. With no
// push time every review child counts.
function reviewOf(task: Task, tasks: Task[]): Task[] {
  const pushed = parseTime(task.pushed_at);
  return tasks.filter((child) => {
    if (child.kind !== 'review' || child.parent_id !== task.id) return false;
    if (child.status === 'queued' || child.status === 'running') return true;
    if (!task.pushed_at || !pushed) return true;
    return millis(child.created_at, Infinity) >= pushed.getTime();
  });
}

// The newest deployment of the task. An unparsable start time counts as the oldest.
function deployOf(task: Task, deployments: Deployment[]): Deployment | undefined {
  let latest: Deployment | undefined;
  for (const deployment of deployments) {
    if (deployment.task_id !== task.id) continue;
    if (!latest || millis(deployment.started_at, -Infinity) > millis(latest.started_at, -Infinity)) latest = deployment;
  }
  return latest;
}

function blockedToken(task: Task, deployments: Deployment[]): Pick<LineToken, 'stage' | 'state' | 'words' | 'failedAt'> {
  const reason = (task.blocked_reason ?? '').trim();
  const lower = reason.toLowerCase();
  if (lower.startsWith('release failed: ')) {
    const failedAt = deployOf(task, deployments)?.verifying_since ? 'health' : 'deploy';
    return {
      stage: 'deploy',
      state: 'rolledback',
      words: lower.includes('rolled back to') ? 'Rolled back' : 'Release failed',
      failedAt,
    };
  }
  let stage: StageKey = 'run';
  if (lower.startsWith('merge failed')) stage = 'merge';
  else if (lower.startsWith('review ')) stage = 'review';
  else if (lower.startsWith('no ci checks')) stage = 'ci';
  else if (lower.startsWith('in review without')) stage = 'pr';
  return { stage, state: 'blocked', words: 'Blocked' };
}

function tokenFor(task: Task, tasks: Task[], deployments: Deployment[]): LineToken {
  const base = {
    id: task.id,
    title: task.title,
    project: task.project,
    since: task.status === 'blocked' && task.blocked_at ? task.blocked_at : task.updated_at,
  };
  const pr = task.pr_number !== undefined ? { pr: task.pr_number } : {};
  const at = (stage: StageKey, state: TokenState, tone: Tone, words: string): LineToken => ({ ...base, ...pr, stage, state, tone, words });

  switch (task.status) {
    case 'queued':
      return at('queued', 'queued', 'muted', 'Queued');
    case 'running':
      return at('run', 'moving', 'info', 'Agent running');
    case 'review':
      if (task.pr_number === undefined) return at('pr', 'moving', 'info', 'Opening the pull request');
      if (reviewOf(task, tasks).length > 0) return at('review', 'moving', 'review', 'In review');
      return at('ci', 'moving', 'info', 'Waiting for checks');
    case 'awaiting_approval':
      return at('merge', 'waiting', 'accent', 'Waiting for your approval');
    case 'merged':
      return at('deploy', 'moving', 'info', 'Merged, waiting to deploy');
    case 'deploying':
      if (deployOf(task, deployments)?.state === 'verifying') return at('health', 'moving', 'info', 'Health check');
      return at('deploy', 'moving', 'info', 'Deploying');
    case 'done':
      return at('done', 'done', 'ok', 'Shipped');
    case 'blocked': {
      const blocked = blockedToken(task, deployments);
      return { ...base, ...pr, stage: blocked.stage, state: blocked.state, tone: 'danger', words: blocked.words, ...(blocked.failedAt ? { failedAt: blocked.failedAt } : {}) };
    }
    default:
      return at('run', 'moving', 'info', 'Agent running');
  }
}

/** One token per task on the line. Pure: the arguments are not changed. */
export function placeTasks(tasks: Task[], deployments: Deployment[]): LineToken[] {
  const tokens: LineToken[] = [];
  for (const task of tasks) {
    if (task.kind === 'review' && task.parent_id) continue;
    if (task.status === 'cancelled' || task.status === 'failed') continue;
    tokens.push(tokenFor(task, tasks, deployments));
  }
  return tokens;
}

export interface StageCount {
  key: StageKey;
  count: number;
  waiting: number;
  stopped: number;
  moving: number;
  tone: 'danger' | 'accent' | 'info' | 'muted';
  hold?: { text: string; tone: Tone };
}

/** Nine entries, one per stage in order: how many tokens are at each stage and in what state. */
export function stageCounts(tokens: LineToken[]): StageCount[] {
  const anyHealthFailed = tokens.some((token) => token.failedAt === 'health');
  return STAGES.map((stage) => {
    const here = tokens.filter((token) => token.stage === stage.key);
    const count = here.length;
    const waiting = here.filter((token) => token.state === 'waiting').length;
    const stoppedTokens = here.filter((token) => token.state === 'blocked' || token.state === 'rolledback');
    const stopped = stoppedTokens.length;
    const moving = here.filter((token) => token.state === 'moving').length;

    let tone: StageCount['tone'] = 'muted';
    let hold: StageCount['hold'];
    if (stopped > 0) {
      tone = 'danger';
      const allRolledBack = stoppedTokens.every((token) => token.state === 'rolledback');
      if (!allRolledBack) hold = { text: 'Blocked', tone: 'danger' };
      else hold = { text: stoppedTokens.some((token) => token.words === 'Rolled back') ? 'Rolled back' : stoppedTokens[0].words, tone: 'danger' };
    } else if (waiting > 0) {
      tone = 'accent';
      hold = { text: 'Needs your approval', tone: 'accent' };
    } else if (moving > 0) {
      tone = 'info';
    }

    if (stage.key === 'health' && anyHealthFailed) {
      tone = 'danger';
      hold = { text: 'Health check failed', tone: 'danger' };
    }
    return { key: stage.key, count, waiting, stopped, moving, tone, ...(hold ? { hold } : {}) };
  });
}

export interface Caption {
  stage: StageKey;
  text: string;
  tone: Tone;
}

const MOVE_CAPTIONS: Partial<Record<StageKey, Caption>> = {
  run: { stage: 'run', text: 'Agent started', tone: 'info' },
  pr: { stage: 'pr', text: 'PR opened', tone: 'info' },
  ci: { stage: 'ci', text: 'Checks started', tone: 'info' },
  review: { stage: 'review', text: 'Review started', tone: 'info' },
  merge: { stage: 'merge', text: 'Merging', tone: 'info' },
  deploy: { stage: 'merge', text: 'Merged', tone: 'ok' },
  health: { stage: 'deploy', text: 'Released', tone: 'info' },
  done: { stage: 'done', text: 'Shipped', tone: 'ok' },
};

/** What just happened to a task, said at the stage where it happened. Null when nothing needs saying. */
export function captionFor(prev: LineToken | undefined, next: LineToken): Caption | null {
  if (!prev) return next.stage === 'queued' ? { stage: 'queued', text: 'New task', tone: 'muted' } : null;
  if (next.state === 'rolledback' && prev.state !== 'rolledback') return { stage: 'deploy', text: next.words, tone: 'danger' };
  if (next.state === 'blocked' && prev.state !== 'blocked') return { stage: next.stage, text: 'Blocked', tone: 'danger' };
  if (next.state === 'waiting' && prev.state !== 'waiting') return { stage: 'merge', text: 'Needs your approval', tone: 'accent' };
  if (prev.state === 'waiting' && next.state !== 'waiting' && stageIndex(next.stage) > stageIndex('merge')) {
    return { stage: 'merge', text: 'Approved', tone: 'ok' };
  }
  const wasStopped = prev.state === 'blocked' || prev.state === 'rolledback';
  if (wasStopped && (next.state === 'moving' || next.state === 'queued')) return { stage: next.stage, text: 'Retrying', tone: 'info' };
  if (next.stage !== prev.stage && stageIndex(next.stage) > stageIndex(prev.stage)) return MOVE_CAPTIONS[next.stage] ?? null;
  return null;
}

export const TRACK = { tokenH: 44, pitch: 50, cap: 3, labelH: 28, pad: 8 } as const;

export interface PlacedToken {
  token: LineToken;
  col: number;
  y: number;
  hidden: boolean;
}

export interface TrackLane {
  project: string;
  top: number;
  height: number;
  count: number;
}

export interface TrackMore {
  project: string;
  stage: StageKey;
  col: number;
  y: number;
  count: number;
}

export interface TrackLayout {
  lanes: TrackLane[];
  placed: PlacedToken[];
  more: TrackMore[];
  height: number;
}

const STATE_RANK: Record<TokenState, number> = { blocked: 0, rolledback: 0, waiting: 1, moving: 2, queued: 3, done: 4 };

/** Where each token sits on the opened track: one lane per project, one column per stage. No DOM. */
export function layoutTrack(tokens: LineToken[]): TrackLayout {
  const { labelH, pitch, pad, cap } = TRACK;
  const cells = new Map<string, number[]>();
  tokens.forEach((token, index) => {
    const key = `${token.project}\u0000${token.stage}`;
    const cell = cells.get(key);
    if (cell) cell.push(index);
    else cells.set(key, [index]);
  });

  const since = (index: number) => millis(tokens[index].since, Infinity);
  const order = (a: number, b: number): number => {
    const ta = tokens[a];
    const tb = tokens[b];
    const byState = STATE_RANK[ta.state] - STATE_RANK[tb.state];
    if (byState !== 0) return byState;
    const bySince = since(a) - since(b);
    if (bySince !== 0 && !Number.isNaN(bySince)) return bySince;
    return ta.id < tb.id ? -1 : ta.id > tb.id ? 1 : 0;
  };

  const projects = [...new Set(tokens.map((token) => token.project))].sort((a, b) => a.localeCompare(b));
  const lanes: TrackLane[] = [];
  const placed: PlacedToken[] = new Array(tokens.length);
  const more: TrackMore[] = [];
  let top = 0;

  for (const project of projects) {
    // Each cell of this lane, its tokens in display order, and the number of rows the lane needs.
    let rows = 1;
    let count = 0;
    for (const stage of STAGES) {
      const cell = cells.get(`${project}\u0000${stage.key}`);
      if (!cell) continue;
      count += cell.length;
      rows = Math.max(rows, Math.min(cell.length, cap));
    }
    const height = labelH + rows * pitch + pad;
    lanes.push({ project, top, height, count });

    for (const stage of STAGES) {
      const cell = cells.get(`${project}\u0000${stage.key}`);
      if (!cell) continue;
      const sorted = [...cell].sort(order);
      const col = stageIndex(stage.key);
      const overflow = sorted.length > cap;
      const shown = overflow ? cap - 1 : sorted.length;
      sorted.forEach((index, rank) => {
        const slot = Math.min(rank, cap - 1);
        const hidden = rank >= shown;
        placed[index] = { token: tokens[index], col, y: top + labelH + slot * pitch, hidden };
      });
      if (overflow) {
        more.push({ project, stage: stage.key, col, y: top + labelH + (cap - 1) * pitch, count: sorted.length - (cap - 1) });
      }
    }
    top += height;
  }

  return { lanes, placed, more, height: top };
}

/** The tasks done on the same local calendar day as `now`, in input order. A reviewer's child task is not shipped work. */
export function doneToday(done: Task[], now: number): Task[] {
  const day = new Date(now);
  return done.filter((task) => {
    const date = parseTime(task.updated_at);
    return task.status === 'done' && task.kind !== 'review' && date !== null && date.getFullYear() === day.getFullYear() && date.getMonth() === day.getMonth() && date.getDate() === day.getDate();
  });
}

/** Tasks that reached done on the same local day as `now`. `capped` means the list may have missed some. */
export function shippedToday(done: Task[], now: number, limit: number): { count: number; capped: boolean } {
  const count = doneToday(done, now).length;
  return { count, capped: done.length >= limit && count === done.length };
}
