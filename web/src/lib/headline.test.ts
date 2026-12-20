import { describe, expect, it } from 'vitest';
import type { Need } from './needs';
import { headlineFor, type HeadlineInput } from './headline';

const base: HeadlineInput = {
  projects: 3,
  owner: true,
  needs: [],
  moving: 0,
  queued: 0,
  shipped: undefined,
  costToday: undefined,
  budget: undefined,
  paused: false,
  live: true,
  failed: false,
  unreachable: false,
};

const approvalNeed = (i: number): Need =>
  ({ kind: 'approval', key: `approval:${i}`, project: 'onett', lamp: 'call', since: '2026-11-05T09:00:00Z', approval: {} }) as unknown as Need;
const problemNeed = (i: number): Need =>
  ({ kind: 'problem', key: `p${i}`, project: 'onett', lamp: 'stop', since: '2026-11-05T09:00:00Z', problem: {} }) as unknown as Need;

const needsOf = (n: number, make = approvalNeed): Need[] => Array.from({ length: n }, (_, i) => make(i));

describe('headlineFor: which sentence comes first', () => {
  it('says the daemon cannot be reached, and that it is retried every 30 seconds', () => {
    const h = headlineFor({ ...base, unreachable: true, live: false });
    expect(h).toMatchObject({ tone: 'muted', text: 'Cannot reach onett', line: { state: 'disconnected', label: 'Disconnected', tone: 'muted' }, facts: [] });
    expect(h.sub).toContain('It tries again every 30 seconds.');
  });

  it('says loading while the project count is not known', () => {
    expect(headlineFor({ ...base, projects: undefined, paused: undefined })).toMatchObject({ text: 'Loading…', sub: '', facts: [] });
  });

  it('says the owner should add a project when there are none, and a non-owner should ask one', () => {
    expect(headlineFor({ ...base, projects: 0 })).toMatchObject({ text: 'Onett is ready', sub: 'No project yet. Add one and give it a first task.' });
    expect(headlineFor({ ...base, projects: 0, owner: false }).sub).toBe('No project yet. Ask an owner to add one.');
  });

  it('says no project yet, not that the list failed, when there are no projects', () => {
    expect(headlineFor({ ...base, projects: 0, failed: true }).text).toBe('Onett is ready');
  });

  it('says it cannot tell what needs you when the list failed', () => {
    expect(headlineFor({ ...base, failed: true })).toMatchObject({ tone: 'muted', text: 'Cannot tell what needs you', sub: 'The list did not load. The error is shown below.' });
  });
});

describe('headlineFor: the needs sentence', () => {
  it('says one thing needs you, in warn when no need is a problem', () => {
    expect(headlineFor({ ...base, needs: needsOf(1) })).toMatchObject({ tone: 'warn', text: 'One thing needs you' });
  });

  it('says two things need you, in danger when a need is a problem', () => {
    const h = headlineFor({ ...base, needs: [approvalNeed(0), problemNeed(1)] });
    expect(h).toMatchObject({ tone: 'danger', text: 'Two things need you' });
  });

  it.each([
    [2, 'Two things need you'],
    [9, 'Nine things need you'],
    [12, '12 things need you'],
  ])('uses the word for %i needs', (n, text) => {
    expect(headlineFor({ ...base, needs: needsOf(n) }).text).toBe(text);
  });

  it('says the line is paused under the needs', () => {
    expect(headlineFor({ ...base, paused: true, needs: needsOf(1) }).sub).toBe('The line is paused: no new runs start.');
  });

  it('says the daily budget is spent under the needs when over budget', () => {
    const h = headlineFor({ ...base, needs: needsOf(1), costToday: 25, budget: 25 });
    expect(h.sub).toBe('The daily budget is spent: no new runs start today.');
  });

  it('is muted, not warn or danger, and says it may be out of date, when the data is old', () => {
    expect(headlineFor({ ...base, live: false, needs: needsOf(1) })).toMatchObject({
      tone: 'muted',
      text: 'One thing needs you',
      sub: 'Onett is not answering right now, so this may be out of date.',
    });
  });
});

describe('headlineFor: all clear', () => {
  it('says work is moving by itself when something is moving', () => {
    expect(headlineFor({ ...base, moving: 2 })).toMatchObject({ tone: 'ok', text: 'All clear', sub: 'Nothing needs you. Work is moving by itself.' });
  });

  it('says nothing is running when nothing is', () => {
    expect(headlineFor(base).sub).toBe('Nothing needs you and nothing is running.');
  });

  it('is muted and says the line is paused when paused', () => {
    expect(headlineFor({ ...base, paused: true })).toMatchObject({ tone: 'muted', sub: 'Nothing needs you. The line is paused: no new runs start.' });
  });

  it('says the budget is spent when over budget', () => {
    expect(headlineFor({ ...base, costToday: 30, budget: 25 }).sub).toBe('Nothing needs you. The daily budget is spent: no new runs start today.');
  });

  it('does not say all clear when not live', () => {
    expect(headlineFor({ ...base, live: false })).toMatchObject({
      tone: 'muted',
      text: 'Nothing needed you at last contact',
      sub: 'Onett is not answering right now, so this may be out of date.',
    });
  });
});

describe('headlineFor: the line', () => {
  it('reads running when there are projects and the line is not paused', () => {
    expect(headlineFor(base).line).toEqual({ state: 'running', label: 'Line running', tone: 'info' });
  });

  it('reads ready with no projects', () => {
    expect(headlineFor({ ...base, projects: 0 }).line).toEqual({ state: 'ready', label: 'Line ready', tone: 'muted' });
  });

  it('reads paused, and unknown before the paused state is known', () => {
    expect(headlineFor({ ...base, paused: true }).line).toEqual({ state: 'paused', label: 'Line paused', tone: 'muted' });
    expect(headlineFor({ ...base, paused: undefined }).line).toEqual({ state: 'unknown', label: 'Line', tone: 'muted' });
  });

  it('reads over budget in warn when the cost has reached the budget', () => {
    expect(headlineFor({ ...base, costToday: 25, budget: 25 }).line).toEqual({ state: 'over_budget', label: 'Over budget', tone: 'warn' });
  });

  it('reads disconnected when the data is old', () => {
    expect(headlineFor({ ...base, live: false }).line.state).toBe('disconnected');
  });
});

describe('headlineFor: facts', () => {
  it('lists in flight, queued and shipped, with a plus when the count is capped', () => {
    const h = headlineFor({ ...base, moving: 5, queued: 8, shipped: { count: 3, capped: true } });
    expect(h.facts).toEqual(['5 in flight', '8 queued', '3+ shipped today']);
  });

  it('leaves the shipped fact out when it is not known', () => {
    expect(headlineFor({ ...base, moving: 1, queued: 0 }).facts).toEqual(['1 in flight', '0 queued']);
  });

  it('gives the spend against the budget, with no percentage under 80%', () => {
    const h = headlineFor({ ...base, costToday: 19.75, budget: 25 });
    expect(h.facts).toEqual(['0 in flight', '0 queued', '$19.75 of $25.00 today']);
  });

  it('adds the percentage from 80% of the budget', () => {
    expect(headlineFor({ ...base, costToday: 20, budget: 25 }).facts.at(-1)).toBe('$20.00 of $25.00 today (80% of the daily budget)');
  });

  it('gives the spend alone when there is no budget', () => {
    expect(headlineFor({ ...base, costToday: 4.1 }).facts.at(-1)).toBe('$4.10 today');
  });

  it('leaves the cost out when it is not known', () => {
    expect(headlineFor({ ...base, budget: 25 }).facts.some((f) => f.includes('today'))).toBe(false);
  });

  it('gives no facts when onett is unreachable, or no projects are known or there are none', () => {
    expect(headlineFor({ ...base, unreachable: true, moving: 2, costToday: 1 }).facts).toEqual([]);
    expect(headlineFor({ ...base, projects: undefined, moving: 2 }).facts).toEqual([]);
    expect(headlineFor({ ...base, projects: 0, moving: 2 }).facts).toEqual([]);
  });
});
