// The one sentence at the top of the Overview page: what the board says about the line right now.
import { approvalSubject } from './approvals';
import { ageWords, type Need } from './needs';

export interface Verdict {
  lamp: 'stop' | 'call' | 'run' | 'off';
  /** The headline, set in capitals by CSS. */
  head: string;
  /** The first words of the sentence, set bold. May be empty. */
  lead: string;
  /** The rest of the sentence. */
  rest: string;
  /** Links to the needs after the first, at most four, in the order of the page. Empty with a single need. */
  then: VerdictLink[];
  /** How many needs follow the ones named in `then`. */
  more: number;
  /** Words after the links ("The line is paused…"). Empty unless the line is paused with needs. */
  tail: string;
}

/** A jump link in the sentence: its words, and the key of the need row it scrolls to. */
export interface VerdictLink {
  label: string;
  target: string;
}

/** The most needs named as links after "Then:"; the rest are counted. */
export const MAX_THEN = 4;

/** The id of a need's row on the page: the link target and the row's `id` agree through this. */
export function needAnchor(key: string): string {
  return `need-${key}`;
}

function linkFor(need: Need): VerdictLink {
  const target = needAnchor(need.key);
  if (need.kind === 'approval') {
    return {
      label: `${capFirst(words(need.approval.kind))} approval on ${need.project}: ${short(approvalSubject(need.approval))}`,
      target,
    };
  }
  const { problem } = need;
  if (problem.kind === 'blocked_tasks') {
    return { label: problem.count >= 2 ? `${problem.count} blocked on ${need.project}` : `Blocked on ${need.project}`, target };
  }
  if (problem.kind === 'failing_loops') {
    const loops = problem.loops?.length ?? problem.count;
    return { label: `${loops} ${loops === 1 ? 'loop' : 'loops'} failing on ${need.project}`, target };
  }
  return { label: `Goal blocked on ${need.project}`, target };
}

export interface VerdictInput {
  /** How many projects are configured; undefined while loading. */
  projects: number | undefined;
  /** Whether the reader is an owner (only owners see the setup steps). */
  owner: boolean;
  needs: Need[];
  activeRuns: number;
  paused: boolean;
  now: number;
  /** True when the problems or the approvals could not be loaded. */
  failed: boolean;
  /** True when onett did not answer: the projects list failed, or a list failed on the network or a 5xx. */
  unreachable: boolean;
  /** Required reads are still loading without a usable result. */
  checking?: boolean;
  /** A required read was refused for this session. */
  denied?: boolean;
  /** A required read failed before any usable result was available. */
  unavailable?: boolean;
  /** A prior result is visible, but a required refresh failed. */
  stale?: boolean;
}

/** Whether a failed request means onett could not be reached (no answer, or a server error), not a refusal. */
export function isUnreachable(error: unknown): boolean {
  if (!error) return false;
  const status = (error as { status?: unknown }).status;
  return typeof status !== 'number' || status >= 500;
}

function words(value: string): string {
  return value.replace(/_/g, ' ');
}

function capFirst(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// A title longer than 100 characters is cut to 99 and an ellipsis, so it cannot bury the sentence.
function short(text: string): string {
  return text.length > 100 ? `${text.slice(0, 99)}…` : text;
}

// A sentence ends in a full stop unless its own text already ends one; empty text stays empty.
function sentence(text: string): string {
  if (text === '') return '';
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

type Parts = Omit<Verdict, 'then' | 'more' | 'tail'> & Partial<Pick<Verdict, 'then' | 'more' | 'tail'>>;

export function verdictFor(input: VerdictInput): Verdict {
  return { then: [], more: 0, tail: '', ...partsFor(input) };
}

function partsFor(input: VerdictInput): Parts {
  const { projects, owner, needs, activeRuns, paused, now, failed, unreachable, checking, denied, unavailable, stale } = input;
  if (denied) return { lamp: 'off', head: 'Overview access denied', lead: '', rest: 'Your account can’t read the information this board needs. Ask an owner to check your access.' };
  if (stale) return { lamp: 'call', head: 'Overview may be out of date', lead: '', rest: '' };
  if (unreachable) {
    return {
      lamp: 'off',
      head: 'Cannot reach onett',
      lead: '',
      rest: 'The page could not load from the daemon. It tries again every 30 seconds. Check that onett is running and that this device can reach it.',
    };
  }
  if (unavailable) return { lamp: 'off', head: 'Cannot load Overview', lead: '', rest: 'The board could not load. Try again.' };
  if (checking && !(projects === 0)) return { lamp: 'off', head: 'Checking what needs you…', lead: '', rest: '' };
  if (projects === undefined) return { lamp: 'off', head: 'Loading…', lead: '', rest: '' };
  if (projects === 0) {
    return {
      lamp: 'off',
      head: 'No projects yet',
      lead: '',
      rest: owner
        ? 'Add a project below to choose a repository for onett to work on.'
        : 'Ask an owner to add a project.',
    };
  }
  if (failed) {
    return { lamp: 'off', head: 'Cannot tell what needs you', lead: '', rest: 'The list did not load. The error is shown below.' };
  }

  const count = needs.length;
  if (count === 0) {
    if (paused) return { lamp: 'off', head: 'Nothing needs you', lead: '', rest: 'The line is paused: no new runs start.' };
    if (activeRuns > 0) {
      return {
        lamp: 'run',
        head: 'Nothing needs you',
        lead: '',
        rest: activeRuns === 1 ? '1 run is active.' : `${activeRuns} runs are active.`,
        };
    }
    return { lamp: 'off', head: 'Nothing needs you', lead: '', rest: 'Nothing is running.' };
  }

  const top = needs[0];
  const project = top.project;
  const age = ageWords(now - Date.parse(top.since));
  let lead: string;
  let start: string;
  let head = count === 1 ? '1 thing needs you' : `${count} things need you`;

  if (top.kind === 'approval') {
    const approval = top.approval;
    lead = `${capFirst(words(approval.kind))} approval on ${project}, asked ${age} ago:`;
    start = sentence(short(approvalSubject(approval)));
  } else {
    const problem = top.problem;
    if (problem.kind === 'blocked_tasks') {
      if (problem.count >= 2) {
        head = `Work is stopped on ${project}`;
        lead = `${problem.count} tasks on ${project} are blocked:`;
        start = sentence(short(problem.title));
      } else {
        lead = `A task on ${project} has been blocked for ${age}:`;
        start = sentence(short(problem.tasks?.[0]?.title ?? problem.title));
      }
    } else if (problem.kind === 'failing_loops') {
      const loops = problem.loops?.length ?? problem.count;
      lead =
        loops === 1
          ? `1 loop on ${project} has been failing for ${age}.`
          : `${loops} loops on ${project} have been failing for ${age}.`;
      start = '';
    } else {
      lead = `A goal on ${project} is blocked:`;
      start = sentence(short(problem.title));
    }
  }

  // The needs after the first are named as links, so the owner need not scroll to learn what follows.
  const rest = count >= 2 ? [start, 'Start there.'] : [start];
  const then = needs.slice(1, 1 + MAX_THEN).map(linkFor);
  // A paused line is part of the board's answer: say so, in the same words as the no-needs case.
  const tail = paused ? 'The line is paused: no new runs start.' : '';
  return { lamp: top.lamp, head, lead, rest: rest.filter((part) => part !== '').join(' '), then, more: Math.max(0, count - 1 - MAX_THEN), tail };
}
