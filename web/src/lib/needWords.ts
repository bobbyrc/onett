// The words for one item in the "needs you" list: its kind, title and the small facts beside it. It
// also reads a blocked task's reason to tell a failed release (and a rollback) from an ordinary block.
import type { Problem, Task } from '../types';
import { shortTime } from './activity';
import { approvalSubject } from './approvals';
import { humanize } from './format';
import { loopLabel } from './loopLabel';
import type { Need } from './needs';
import { formatRelative, parseTime } from './time';

export interface NeedWords {
  kind: string;
  title: string;
  meta: string[];
  /** When it was asked or went wrong: not on the row, but in its tooltip. */
  age: string;
  tone: 'danger' | 'accent';
  rollback: boolean;
}

export interface ReleaseFailure {
  text: string;
  rolledBackTo?: string;
  incidentId?: string;
}

const RELEASE_PREFIX = 'release failed: ';

/** Reads a "release failed: ..." block reason. Null for any other reason. */
export function releaseFailure(reason: string | undefined): ReleaseFailure | null {
  const trimmed = (reason ?? '').trim();
  if (!trimmed.toLowerCase().startsWith(RELEASE_PREFIX)) return null;
  const text = trimmed.slice(RELEASE_PREFIX.length).replace(/;\s*incident task [A-Za-z0-9_-]+\s*$/i, '').trim();
  const incident = [...trimmed.matchAll(/incident task ([A-Za-z0-9_-]+)/gi)].pop();
  const rolled = /rolled back to ([^;\s]+)/i.exec(trimmed);
  return {
    text,
    ...(rolled ? { rolledBackTo: rolled[1] } : {}),
    ...(incident ? { incidentId: incident[1] } : {}),
  };
}

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The words for one "needs you" item. `task` is the approval's or the problem's task, when known. */
export function needWords(need: Need, task: Task | undefined, now: number): NeedWords {
  const rel = (value: string | undefined): string => {
    const date = parseTime(value);
    return date ? formatRelative(date, now) : '';
  };
  const sinceWords = (value: string | undefined): string => {
    const date = parseTime(value);
    return date ? `since ${shortTime(date, now)}` : '';
  };
  const told = (problem: Problem): string => {
    const date = parseTime(problem.told_at);
    return date ? `told you ${shortTime(date, now)}` : '';
  };
  const keep = (parts: string[]): string[] => parts.filter((part) => part !== '');
  const ages = (...parts: string[]): string => keep(parts).join(' · ');

  if (need.kind === 'approval') {
    const approval = need.approval;
    const kind =
      approval.kind === 'merge' ? 'Approve this merge' : approval.kind === 'command' ? 'Approve a command' : `Approve: ${humanize(approval.kind)}`;
    let risk = '';
    if (task) risk = task.risk ? `${task.risk} risk` : 'unrated risk';
    return {
      kind,
      title: approvalSubject(approval),
      meta: keep([approval.project, task?.pr_number ? `PR #${task.pr_number}` : '', risk]),
      age: `asked ${rel(approval.created_at)}`,
      tone: 'accent',
      rollback: false,
    };
  }

  const problem = need.problem;
  if (problem.kind === 'blocked_tasks' && problem.count >= 2) {
    return {
      kind: `${problem.count} tasks blocked`,
      title: capitalise(problem.title),
      meta: keep([problem.project]),
      age: ages(sinceWords(problem.since), told(problem)),
      tone: 'danger',
      rollback: false,
    };
  }
  if (problem.kind === 'blocked_tasks') {
    const failure = releaseFailure(task?.blocked_reason);
    const rollback = failure !== null;
    const listed = problem.tasks?.[0];
    let kind = 'A task is blocked';
    if (rollback) kind = failure.rolledBackTo ? 'A release was rolled back' : 'A release failed';
    return {
      kind,
      title: listed?.title ?? capitalise(problem.title),
      meta: keep([problem.project, listed ? `attempt ${listed.attempts} of ${listed.max_attempts}` : '']),
      age: ages(rel(problem.since), told(problem)),
      tone: 'danger',
      rollback,
    };
  }
  if (problem.kind === 'failing_loops') {
    const n = problem.loops?.length ?? problem.count;
    const names = (problem.loops ?? []).map((loop) => loopLabel(loop.name));
    return {
      kind: n === 1 ? '1 loop is failing' : `${n} loops are failing`,
      title: names.length > 0 ? names.join(', ') : 'Loops are failing',
      meta: keep([problem.project]),
      age: ages(sinceWords(problem.since), told(problem) || 'not told yet'),
      tone: 'danger',
      rollback: false,
    };
  }
  return {
    kind: 'A goal is blocked',
    title: problem.title,
    meta: keep([problem.project]),
    age: ages(rel(problem.since), told(problem)),
    tone: 'danger',
    rollback: false,
  };
}
