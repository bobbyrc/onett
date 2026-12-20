// The one sentence at the top of the Overview page: what needs the owner, and the line's state as a
// word with its mark. Pure rules; the page only shows what this file decides.
import { formatCost } from './format';
import type { Need } from './needs';
import type { Tone } from './status';

export type LineState = 'running' | 'paused' | 'disconnected' | 'over_budget' | 'ready' | 'unknown';

export interface Headline {
  /** The hero mark's tone (its shape follows from the tone). */
  tone: Tone;
  text: string;
  /** One sentence under it; '' when there is nothing to add. */
  sub: string;
  line: { state: LineState; label: string; tone: Tone };
  facts: string[];
}

export interface HeadlineInput {
  projects: number | undefined;
  owner: boolean;
  needs: Need[];
  moving: number;
  queued: number;
  shipped: { count: number; capped: boolean } | undefined;
  costToday: number | undefined;
  budget: number | undefined;
  paused: boolean | undefined;
  live: boolean;
  failed: boolean;
  unreachable: boolean;
}

const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

function lineOf(input: HeadlineInput): Headline['line'] {
  const { costToday, budget, paused, live, unreachable, projects } = input;
  if (unreachable || !live) return { state: 'disconnected', label: 'Disconnected', tone: 'muted' };
  if (paused === undefined) return { state: 'unknown', label: 'Line', tone: 'muted' };
  if (paused) return { state: 'paused', label: 'Line paused', tone: 'muted' };
  if ((budget ?? 0) > 0 && costToday !== undefined && costToday >= (budget ?? 0)) {
    return { state: 'over_budget', label: 'Over budget', tone: 'warn' };
  }
  if (projects === 0) return { state: 'ready', label: 'Line ready', tone: 'muted' };
  return { state: 'running', label: 'Line running', tone: 'info' };
}

function factsOf(input: HeadlineInput): string[] {
  const { projects, moving, queued, shipped, costToday, budget, unreachable } = input;
  if (unreachable || projects === undefined || projects === 0) return [];
  const facts = [`${moving} in flight`, `${queued} queued`];
  if (shipped) facts.push(`${shipped.count}${shipped.capped ? '+' : ''} shipped today`);
  if (budget !== undefined && budget > 0) {
    if (costToday !== undefined) {
      const share = costToday / budget;
      const pct = share >= 0.8 ? ` (${Math.round(share * 100)}% of the daily budget)` : '';
      facts.push(`${formatCost(costToday)} of ${formatCost(budget)} today${pct}`);
    }
  } else if (costToday !== undefined) {
    facts.push(`${formatCost(costToday)} today`);
  }
  return facts;
}

/** The page's headline for the current state. Pure: the input is not changed. */
export function headlineFor(input: HeadlineInput): Headline {
  const { projects, owner, needs, moving, paused, live, failed, unreachable } = input;
  const line = lineOf(input);
  const facts = factsOf(input);
  const overBudget = line.state === 'over_budget';

  if (unreachable) {
    return {
      tone: 'muted',
      text: 'Cannot reach onett',
      sub: 'The page could not load from the daemon. It tries again every 30 seconds. Check that onett is running and that this device can reach it.',
      line,
      facts,
    };
  }
  if (projects === undefined) return { tone: 'muted', text: 'Loading…', sub: '', line, facts };
  if (projects === 0) {
    return {
      tone: 'muted',
      text: 'Onett is ready',
      sub: owner ? 'No project yet. Add one and give it a first task.' : 'No project yet. Ask an owner to add one.',
      line,
      facts,
    };
  }
  if (failed) {
    return { tone: 'muted', text: 'Cannot tell what needs you', sub: 'The list did not load. The error is shown below.', line, facts };
  }

  const quiet = !live;
  const stale = 'Onett is not answering right now, so this may be out of date.';
  if (needs.length > 0) {
    const n = needs.length;
    let sub = '';
    if (paused === true) sub = 'The line is paused: no new runs start.';
    else if (overBudget) sub = 'The daily budget is spent: no new runs start today.';
    const tone: Tone = needs.some((need) => need.kind === 'problem') ? 'danger' : 'warn';
    return {
      tone: quiet ? 'muted' : tone,
      sub: quiet ? stale : sub,
      text: `${NUM[n] ?? n} ${n === 1 ? 'thing needs' : 'things need'} you`,
      line,
      facts,
    };
  }

  if (quiet) return { tone: 'muted', text: 'Nothing needed you at last contact', sub: stale, line, facts };
  let sub: string;
  if (paused === true) sub = 'Nothing needs you. The line is paused: no new runs start.';
  else if (overBudget) sub = 'Nothing needs you. The daily budget is spent: no new runs start today.';
  else if (moving > 0) sub = 'Nothing needs you. Work is moving by itself.';
  else sub = 'Nothing needs you and nothing is running.';
  const tone: Tone = paused === true ? 'muted' : 'ok';
  return { tone, text: 'All clear', sub, line, facts };
}
