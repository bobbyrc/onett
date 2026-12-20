// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Approval, Problem, ProjectView } from '../types';
import { Overview } from './Overview';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));
vi.mock('../events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../events')>()),
  useLiveStatus: () => 'live',
  subscribe: () => () => {},
}));

// Nothing is ever answered, so what the test seeds is what stays on screen.
beforeEach(() => vi.stubGlobal('fetch', () => new Promise(() => {})));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const project: ProjectView = {
  name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default',
  deploy: null, observe: [], paused: false, paused_by: '',
  counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
};
const problem: Problem = {
  kind: 'blocked_tasks', project: 'alpha', key: 'p1', title: 'checks failed', detail: 'exit status 2', count: 1,
  since: '2026-01-01T10:00:00Z', tasks: [{ id: 't1', title: 'Fix it', attempts: 2, max_attempts: 3 }],
};
const approval: Approval = {
  id: 'ap1', task_id: 't2', project: 'alpha', kind: 'merge', title: 'Merge the retry fix', reason: 'Touches the scheduler',
  status: 'pending', head_sha: 'abcdef1234567890', created_at: '2026-01-01T11:00:00Z',
};

const Where = () => <p data-testid="where">{useLocation().search}</p>;

function show(seed: { projects?: ProjectView[]; problems?: Problem[]; approvals?: Approval[] }, entry = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.projectsAll, seed.projects ?? [project]);
  client.setQueryData(keys.problemsAll, seed.problems ?? []);
  client.setQueryData(keys.approvalList('pending'), seed.approvals ?? []);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Overview />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const pane = () => document.querySelector('[data-pane]') as HTMLElement;

describe('Inbox page', () => {
  it('counts what needs the owner, lists the problem first and opens it', () => {
    show({ problems: [problem], approvals: [approval] });
    expect(screen.getByText('Two things need you')).toBeTruthy();
    const rows = document.querySelectorAll('.q-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Fix it');
    expect(rows[1].textContent).toContain('Merge the retry fix');
    expect(screen.getByText('Decision 1 of 2')).toBeTruthy();
    expect(pane().querySelector('[data-key="r"]')).toBeTruthy();
  });

  it('opens the decision named by the need parameter', () => {
    show({ problems: [problem], approvals: [approval] }, '/?need=approval%3Aap1');
    expect(screen.getByText('Decision 2 of 2')).toBeTruthy();
    expect(pane().querySelector('[data-key="a"]')).toBeTruthy();
  });

  it('opens the decision an old #need- link names', () => {
    show({ problems: [problem], approvals: [approval] }, '/#need-approval:ap1');
    expect(screen.getByText('Decision 2 of 2')).toBeTruthy();
  });

  it('moves to the next decision on j', () => {
    show({ problems: [problem], approvals: [approval] });
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(decodeURIComponent(screen.getByTestId('where').textContent ?? '')).toBe('?need=approval:ap1');
  });

  it('clicks the marked button on a, but not while typing', () => {
    show({ approvals: [approval] });
    const approve = pane().querySelector('[data-key="a"]') as HTMLElement;
    const clicked = vi.fn((event: Event) => event.preventDefault());
    approve.addEventListener('click', clicked);
    const input = document.getElementById('new-work-input') as HTMLInputElement;
    input.focus();
    fireEvent.keyDown(input, { key: 'a' });
    expect(clicked).not.toHaveBeenCalled();
    input.blur();
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('says all clear and shows the calm card when nothing needs the owner', () => {
    show({});
    expect(screen.getByText('All clear')).toBeTruthy();
    expect(screen.getByText('Nothing needs you.')).toBeTruthy();
    expect(screen.getByText('Nothing right now.')).toBeTruthy();
  });

  it('is ready for a first project when there is none', () => {
    show({ projects: [] });
    expect(screen.getByText('Onett is ready')).toBeTruthy();
  });
});
