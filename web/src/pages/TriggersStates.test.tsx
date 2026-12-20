// @vitest-environment jsdom
// The Triggers list and Trigger detail pages in their non-happy states: loading, load failure,
// the verdict sentence, pills for states and outcomes, and what a viewer who is not an owner sees.
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trigger, TriggerFiring } from '../types';
import { Triggers } from './Triggers';
import { TriggerDetail } from './TriggerDetail';

// One set of hook answers for both pages; each test sets what it needs.
const state = vi.hoisted(() => ({
  owner: true,
  triggers: {} as Record<string, unknown>,
  firings: {} as Record<string, unknown>,
  detail: {} as Record<string, unknown>,
  triggerFirings: {} as Record<string, unknown>,
}));

vi.mock('../triggerQueries', () => ({
  useTriggers: () => state.triggers,
  useAllTriggerFirings: () => state.firings,
  useTrigger: () => state.detail,
  useTriggerFirings: () => state.triggerFirings,
  useRunTrigger: () => ({ mutate: vi.fn(), isPending: false, error: null, variables: undefined }),
  usePatchTrigger: () => ({ mutate: vi.fn(), isPending: false, error: null, variables: undefined }),
  useDeleteTrigger: () => ({ mutate: vi.fn(), isPending: false, error: null, variables: undefined }),
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useProjects: () => ({ isSuccess: true, data: [{ name: 'onett', repo: 'bobbyrc/onett' }], error: null }),
}));

vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: () => state.owner,
}));

vi.mock('../components/TriggerDialog', () => ({
  TriggerDialog: () => <div data-testid="dialog" />,
}));

const stamp = '2026-11-12T11:00:00Z';

const failing: Trigger = {
  id: 't-fail',
  name: 'Failing sweep',
  kind: 'schedule',
  project: 'onett',
  prompt: 'Sweep.',
  enabled: true,
  cron: '0 5 * * *',
  time_zone: 'UTC',
  next_run_at: '2999-01-01T05:00:00Z',
  created_at: stamp,
  updated_at: stamp,
  last_firing: { id: 'f-fail', trigger_id: 't-fail', at: stamp, cause: 'schedule', outcome: 'failed', reason: 'boom' },
};

const issue: Trigger = {
  id: 't-issue',
  name: 'Bug reports',
  kind: 'github_issue',
  project: 'onett',
  prompt: 'Triage.',
  enabled: true,
  label: 'bug',
  created_at: stamp,
  updated_at: stamp,
};

const started: TriggerFiring = { id: 'f-1', trigger_id: 't-issue', at: stamp, cause: 'github_issue', issue_number: 9, outcome: 'started' };

const ok = (data: unknown) => ({ isSuccess: true, isError: false, error: null, data });

beforeEach(() => {
  state.owner = true;
  state.triggers = ok([failing, issue]);
  state.firings = ok([started]);
  state.detail = { isError: false, error: null, data: failing };
  state.triggerFirings = ok([]);
});

afterEach(cleanup);

const renderList = () =>
  render(
    <MemoryRouter initialEntries={['/triggers']}>
      <Triggers />
    </MemoryRouter>,
  );

const renderDetail = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/triggers/:id" element={<TriggerDetail />} />
        <Route path="/triggers" element={<p>LIST</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('Triggers list states', () => {
  it('shows a skeleton while the triggers first load', () => {
    state.triggers = { isSuccess: false, isError: false, error: null, data: undefined, fetchStatus: 'fetching' };
    renderList();
    expect(screen.getByText('Loading triggers…')).toBeTruthy();
    expect(screen.queryByRole('region', { name: /^Rules/ })).toBeNull();
  });

  it('says onett cannot be reached, with a retry, when the first load fails', () => {
    state.triggers = { isSuccess: false, isError: true, error: new Error('x'), data: undefined, refetch: vi.fn() };
    renderList();
    expect(screen.getByText('Cannot reach onett.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('puts the failing trigger in the verdict sentence, in danger', () => {
    const { container } = renderList();
    const verdict = container.querySelector('.ops-verdict');
    expect(verdict?.classList.contains('tone-danger')).toBe(true);
    expect(verdict?.textContent).toContain('1 trigger’s last firing failed');
    expect(verdict?.textContent).toContain('2 on · 0 off');
  });

  it('shows a failed last firing as a danger pill on the card', () => {
    const { container } = renderList();
    const card = container.querySelector('article[data-lamp="stop"]');
    const pill = card?.querySelector('.trg-rule-state .pill');
    expect(pill?.classList.contains('tone-danger')).toBe(true);
    expect(pill?.textContent).toBe('Last firing failed');
  });

  it('shows a firing outcome as a pill', () => {
    const { container } = renderList();
    const pill = container.querySelector('.trg-fire .pill');
    expect(pill?.classList.contains('tone-info')).toBe(true);
    expect(pill?.textContent).toBe('Started');
  });

  it('tells a viewer who is not an owner why there are no controls, in the ops-why paragraph', () => {
    state.owner = false;
    renderList();
    const why = screen.getByText('Only an owner can add or change triggers.');
    expect(why.tagName).toBe('P');
    expect(why.classList.contains('ops-why')).toBe(true);
  });
});

describe('Trigger detail states', () => {
  it('links back to the list', () => {
    renderDetail('/triggers/t-fail');
    expect(screen.getByRole('link', { name: 'All triggers' }).getAttribute('href')).toBe('/triggers');
  });

  it('says when the next firing is, for an enabled schedule', () => {
    renderDetail('/triggers/t-fail');
    const verdict = document.querySelector('.ops-verdict');
    expect(verdict?.textContent?.startsWith('Next firing')).toBe(true);
  });

  it('says the trigger is off, for a switched-off one', () => {
    state.detail = { isError: false, error: null, data: { ...failing, enabled: false } };
    renderDetail('/triggers/t-fail');
    const verdict = document.querySelector('.ops-verdict');
    expect(verdict?.textContent?.startsWith('Off')).toBe(true);
    expect(verdict?.textContent).toContain('It does not fire until it is turned on.');
  });

  it('says it waits for the next issue, for an issue trigger', () => {
    state.detail = { isError: false, error: null, data: issue };
    renderDetail('/triggers/t-issue');
    expect(document.querySelector('.ops-verdict')?.textContent).toContain('Waiting for the next issue');
  });

  it('gives a viewer who is not an owner the why paragraph and no buttons', () => {
    state.owner = false;
    renderDetail('/triggers/t-fail');
    expect(screen.getByText('Only an owner can add or change triggers.').classList.contains('ops-why')).toBe(true);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('shows a skeleton while the firings first load', () => {
    state.triggerFirings = { isSuccess: false, isError: false, error: null, data: undefined, fetchStatus: 'fetching' };
    renderDetail('/triggers/t-fail');
    expect(screen.getByText('Loading firings…')).toBeTruthy();
  });
});
