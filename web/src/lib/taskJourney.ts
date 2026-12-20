// A task's journey: the nine stages a task passes through on its way to done, and the state of
// each one. Pure, so the rules can be tested without rendering. The page draws it as a track.
import type { Tone } from './status';
import { toneFor } from './status';
import type { DeployState, Task, TaskStatus } from '../types';
import { releaseFailure } from './needWords';

export type StageKey = 'queued' | 'run' | 'pr' | 'ci' | 'review' | 'merge' | 'deploy' | 'health' | 'done';
/** passed: behind the task. current: where it is now. stopped: where it halted. skipped: never
 * needed. ahead: not reached yet. */
export type StageState = 'passed' | 'current' | 'stopped' | 'skipped' | 'ahead';
/** How the task is moving: moving by itself, waiting for a person, stopped, not started, done. */
export type Motion = 'moving' | 'waiting' | 'stopped' | 'idle' | 'done';

export interface Stage {
  key: StageKey;
  label: string;
  what: string;
  state: StageState;
}

export interface Journey {
  /** Always nine, in order. */
  stages: Stage[];
  motion: Motion;
  tone: Tone;
  /** Index of the first current or stopped stage; 8 when done. */
  at: number;
  where: string;
  /** What to say under the stage a stopped task halted at ("Rolled back"), when there is more to say than the stage. */
  note?: string;
}

export interface JourneyInput {
  status: TaskStatus;
  hasPR: boolean;
  merged: boolean;
  deployState?: DeployState;
  deployed?: boolean;
  /** The release was rolled back: the task stops at Deploy, where the track keeps it too. */
  rolledBack?: boolean;
}

export const STAGE_COUNT = 9;

const STAGES: { key: StageKey; label: string; what: string }[] = [
  { key: 'queued', label: 'Queued', what: 'Waiting for a free agent' },
  { key: 'run', label: 'Agent run', what: 'An agent is writing the change' },
  { key: 'pr', label: 'PR open', what: 'onett opened the pull request' },
  { key: 'ci', label: 'CI', what: 'Checks are running' },
  { key: 'review', label: 'Review', what: 'A second agent reviews the diff' },
  { key: 'merge', label: 'Merge', what: 'The risk policy merges it, or asks you' },
  { key: 'deploy', label: 'Deploy', what: 'Releasing the merged change' },
  { key: 'health', label: 'Health check', what: 'Watching the release' },
  { key: 'done', label: 'Done', what: 'Finished' },
];

const MOTION: Partial<Record<TaskStatus, Motion>> = {
  queued: 'idle',
  running: 'moving',
  review: 'moving',
  awaiting_approval: 'waiting',
  merged: 'moving',
  deploying: 'moving',
  blocked: 'stopped',
  failed: 'stopped',
  cancelled: 'idle',
  done: 'done',
};

/** The zone: the stage keys the task is at, and the state they are in. */
function zoneOf(input: JourneyInput): { keys: StageKey[]; state: StageState } {
  const { status, hasPR, merged, deployState } = input;
  switch (status) {
    case 'queued':
      return { keys: ['queued'], state: 'current' };
    case 'running':
      return { keys: ['run'], state: 'current' };
    // onett cannot tell CI from review, so both are lit.
    case 'review':
      return { keys: ['ci', 'review'], state: 'current' };
    case 'awaiting_approval':
      return { keys: ['merge'], state: 'current' };
    case 'merged':
      return { keys: ['deploy'], state: 'current' };
    case 'deploying':
      return { keys: [deployState === 'verifying' ? 'health' : 'deploy'], state: 'current' };
    case 'done':
      return { keys: [], state: 'passed' };
    default:
      if (merged) return { keys: ['deploy'], state: 'stopped' };
      if (hasPR) return { keys: ['ci', 'review'], state: 'stopped' };
      return { keys: ['run'], state: 'stopped' };
  }
}

const AFTER_PR: StageKey[] = ['pr', 'ci', 'review', 'merge', 'deploy', 'health'];

export function taskJourney(input: JourneyInput): Journey {
  const { status, hasPR, merged, deployed } = input;
  const zone = zoneOf(input);
  const first = zone.keys.length ? STAGES.findIndex((s) => s.key === zone.keys[0]) : STAGE_COUNT - 1;
  const last = zone.keys.length ? STAGES.findIndex((s) => s.key === zone.keys[zone.keys.length - 1]) : STAGE_COUNT - 1;

  const stages: Stage[] = STAGES.map((s, index): Stage => {
    let state: StageState;
    if (status === 'done') {
      state = 'passed';
      const skipped = !hasPR && !merged ? AFTER_PR.includes(s.key) : deployed === false && (s.key === 'deploy' || s.key === 'health');
      if (skipped) state = 'skipped';
    } else if (index < first) {
      state = 'passed';
    } else if (index <= last) {
      state = zone.state;
    } else {
      state = 'ahead';
    }
    // The last stage is "Live" for a task that has a release, "Done" for one that only merges.
    return { ...s, label: s.key === 'done' && deployed ? 'Live' : s.label, state };
  });

  const labels = zone.keys.map((key) => STAGES.find((s) => s.key === key)?.label ?? '');
  const where =
    status === 'done'
      ? 'Done'
      : labels.length === 2
        ? `${labels[0]} and ${labels[1].toLowerCase()}`
        : labels[0] ?? '';

  return {
    stages,
    motion: MOTION[status] ?? 'idle',
    tone: toneFor('task', status),
    at: status === 'done' ? STAGE_COUNT - 1 : first,
    where,
    ...(zone.state === 'stopped' && merged && (input.rolledBack || input.deployState === 'rolled_back') ? { note: 'Rolled back' } : {}),
  };
}

/** From a task as the API sends it. */
export function journeyOf(
  task: Pick<Task, 'status' | 'pr_number' | 'merge_sha' | 'blocked_reason'>,
  deploy?: { state: DeployState } | null,
): Journey {
  // A release only fails after a merge, so a task stopped by one is past Merge even if the merge
  // commit or the deployment record did not load.
  const failed = task.status === 'blocked' ? releaseFailure(task.blocked_reason) : null;
  return taskJourney({
    status: task.status,
    hasPR: Boolean(task.pr_number),
    merged: Boolean(task.merge_sha) || failed !== null,
    deployState: deploy?.state,
    deployed: failed !== null ? true : deploy === undefined ? undefined : deploy !== null,
    rolledBack: Boolean(failed?.rolledBackTo),
  });
}

const MOTION_WORDS: Record<Motion, string> = {
  moving: 'moving',
  waiting: 'waiting for you',
  stopped: 'stopped',
  idle: 'not moving',
  done: 'done',
};

/** "Stage 4 of 9: CI and review, moving" — the spoken form of a journey. */
export function journeyLabel(j: Journey): string {
  if (j.motion === 'done') return `All ${STAGE_COUNT} stages done`;
  return `Stage ${j.at + 1} of ${STAGE_COUNT}: ${j.where}, ${MOTION_WORDS[j.motion]}`;
}
