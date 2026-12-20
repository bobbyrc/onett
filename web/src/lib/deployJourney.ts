// The Deploys page's pure logic: a release's three stages, its words, its duration and the page's one sentence.
import type { Deployment, DeployState } from '../types';
import type { Tone } from './status';
import type { TrackStep } from '../components/ops/Track';
import { deployStopped, latestDeploys } from './boardDeploy';
import { shortSha } from './format';
import { formatDuration, formatRelative, parseTime } from './time';

/** A release still on its way: it has not reached healthy, failed or rolled back. */
export function inFlight(state: DeployState): boolean {
  return state === 'pending' || state === 'deploying' || state === 'verifying';
}

/** The three stages of a release and where this one is. */
export function deployJourney(d: Pick<Deployment, 'state' | 'verifying_since'>): TrackStep[] {
  const label = ['Deploy', 'Health check', 'Live'];
  let steps: Omit<TrackStep, 'label'>[];
  switch (d.state) {
    case 'pending':
      steps = [{ state: 'todo', belt: 'todo' }, { state: 'todo', belt: 'todo' }, { state: 'todo' }];
      break;
    case 'deploying':
      steps = [{ state: 'now', belt: 'moving' }, { state: 'todo', belt: 'todo' }, { state: 'todo' }];
      break;
    case 'verifying':
      steps = [{ state: 'done', belt: 'done' }, { state: 'now', belt: 'moving' }, { state: 'todo' }];
      break;
    case 'healthy':
      steps = [{ state: 'done', belt: 'done' }, { state: 'done', belt: 'done' }, { state: 'done' }];
      break;
    case 'rolled_back':
      steps = [{ state: 'done', belt: 'done' }, { state: 'stopped', belt: 'todo' }, { state: 'todo' }];
      break;
    default:
      // A failure after the health check started stopped there; one before it stopped at the deploy.
      steps = parseTime(d.verifying_since)
        ? [{ state: 'done', belt: 'done' }, { state: 'stopped', belt: 'todo' }, { state: 'todo' }]
        : [{ state: 'stopped', belt: 'todo' }, { state: 'todo', belt: 'todo' }, { state: 'todo' }];
  }
  return steps.map((s, i) => ({ label: label[i], ...s }));
}

/** What a release in flight is doing, in words. Must never contain the word "deploying" (an e2e test finds the status pill by that word). */
export function flightWords(d: Deployment, now: number): string {
  if (d.state === 'pending') return 'Waiting to start';
  if (d.state === 'deploying') {
    const started = parseTime(d.started_at);
    return started ? `Started ${formatRelative(started, now)}` : 'Started';
  }
  const since = parseTime(d.verifying_since);
  return since ? `Health check running for ${formatDuration(now - since.getTime())}` : 'Health check running';
}

/** How long a finished release took: updated_at minus started_at, as formatDuration; '—' when either does not parse or the result is negative. */
export function tookWords(d: Deployment): string {
  const started = parseTime(d.started_at);
  const updated = parseTime(d.updated_at);
  if (!started || !updated) return '—';
  const ms = updated.getTime() - started.getTime();
  return ms < 0 ? '—' : formatDuration(ms);
}

export interface DeployVerdict {
  tone: Tone;
  live: boolean;
  main: string;
  rest?: string;
}

/** The page's one sentence. `rows` is what the page shows (non-empty). `capped` adds the scope. */
export function deployVerdict(rows: readonly Deployment[], capped: boolean): DeployVerdict {
  const flight = rows.filter((d) => inFlight(d.state));
  const latest = [...latestDeploys(rows).values()];
  const stopped = latest.filter((d) => deployStopped(d.state));
  const flying = flight.length === 0 ? undefined : flight.length === 1 ? '1 release in flight' : `${flight.length} releases in flight`;
  let v: DeployVerdict;
  // A project whose last release did not go live comes first, even while another release is on
  // its way: the sentence must not hide a failure behind a release in flight.
  if (stopped.length === 1) {
    const d = stopped[0];
    v = {
      tone: 'danger',
      live: false,
      main: d.state === 'rolled_back' ? `${d.project}: the last release was rolled back` : `${d.project}: the last release failed`,
      rest: flying,
    };
  } else if (stopped.length > 1) {
    v = {
      tone: 'danger',
      live: false,
      main: `${stopped.length} projects’ last release did not go live`,
      rest: [stopped.map((d) => d.project).join(', '), flying].filter(Boolean).join(' · '),
    };
  } else if (flying) {
    v = {
      tone: 'info',
      live: true,
      main: flying,
      rest: flight.length === 1 ? `${flight[0].project} · ${shortSha(flight[0].ref)}` : undefined,
    };
  } else {
    v = {
      tone: 'ok',
      live: false,
      main: latest.length === 1 ? `${latest[0].project}: the last release is healthy` : `The last release of all ${latest.length} projects is healthy`,
    };
  }
  if (capped) v.rest = v.rest ? `${v.rest} · from the newest 200 releases` : 'from the newest 200 releases';
  return v;
}
