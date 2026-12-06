// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import { shortTime } from '../lib/activity';
import type { Approval, Problem, ProjectView } from '../types';
import { Overview } from './Overview';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// onett does not answer: every request fails like a dropped network.
const down = () => vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));

const show = (seed: (client: QueryClient) => void) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('Overview when onett does not answer', () => {
  it('shows only the verdict when nothing was ever loaded', async () => {
    down();
    show(() => {});
    expect(await screen.findByText('Cannot reach onett')).toBeTruthy();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.queryByText('Activity')).toBeNull();
  });

  it('keeps the old data and says how old it is when a refetch fails', async () => {
    down();
    // Always in the past (a fixed clock time is in the future when CI runs early in the day, and
    // react-query then treats the data as fresh and never refetches).
    const at = Date.now() - 5 * 60_000;
    const since = shortTime(new Date(at), Date.now());
    show((client) => {
      const project: ProjectView = {
        name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default',
        deploy: null, observe: [], paused: false, paused_by: '',
        counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
      };
      client.setQueryData(keys.projectsAll, [project], { updatedAt: at });
      client.setQueryData(keys.problemsAll, [], { updatedAt: at });
      client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    });
    await waitFor(() => expect(screen.getByText(new RegExp(`Not updated since ${since}\\.`))).toBeTruthy());
    expect(screen.getByText(/this is what it last said/)).toBeTruthy();
    expect(screen.queryByText('Cannot reach onett')).toBeNull();
  });

  it('does not claim setup is empty when a cached empty project list fails to refresh', async () => {
    let projectReads = 0;
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/projects') && projectReads++ > 0) return Promise.resolve(new Response('unavailable', { status: 500 }));
      const body = path.includes('/projects') ? [] : path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    const at = Date.now() - 5 * 60_000;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(keys.projectsAll, [], { updatedAt: at });
    client.setQueryData(keys.problemsAll, [], { updatedAt: at });
    client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    render(<QueryClientProvider client={client}><MemoryRouter><Overview /></MemoryRouter></QueryClientProvider>);
    void client.refetchQueries({ queryKey: keys.projectsAll });

    expect(screen.getByText('Finish setting up onett')).toBeTruthy();
    expect(screen.getByText('Project activity appears here after you add a project.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Cannot reach onett')).toBeTruthy());
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText('Finish setting up onett')).toBeNull();
    expect(screen.queryByText('Project activity appears here after you add a project.')).toBeNull();
  });

  it('keeps the access error and removes empty-state claims after a cached-empty 403', async () => {
    let projectReads = 0;
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/projects') && projectReads++ > 0) {
        return Promise.resolve(new Response(JSON.stringify({ error: 'Owner access required' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
      }
      const body = path.includes('/projects') ? [] : path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    const at = Date.now() - 5 * 60_000;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(keys.projectsAll, [], { updatedAt: at });
    client.setQueryData(keys.problemsAll, [], { updatedAt: at });
    client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    render(<QueryClientProvider client={client}><MemoryRouter><Overview /></MemoryRouter></QueryClientProvider>);
    void client.refetchQueries({ queryKey: keys.projectsAll });

    await waitFor(() => expect(screen.getByText('Owner access required')).toBeTruthy());
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText('Finish setting up onett')).toBeNull();
    expect(screen.queryByText('Project activity appears here after you add a project.')).toBeNull();
  });

  it('removes cached problem rows and verdict links after a problems 403', async () => {
    let problemReads = 0;
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/problems') && problemReads++ > 0) {
        return Promise.resolve(new Response(JSON.stringify({ error: 'Overview access denied' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
      }
      const body = path.includes('/projects')
        ? [{ name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default', deploy: null, observe: [], paused: false, paused_by: '', counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 1 } }]
        : path.includes('/control')
          ? { paused: false, pause: null }
          : path.includes('/stats')
            ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 }
            : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    const problem: Problem = {
      kind: 'blocked_tasks', project: 'alpha', key: 'blocked_tasks:alpha:t1', title: 'stale problem', detail: '', count: 1,
      since: new Date().toISOString(), tasks: [{ id: 't1', title: 'stale task', attempts: 1, max_attempts: 1 }],
    };
    const at = Date.now() - 5 * 60_000;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(keys.projectsAll, [{ name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default', deploy: null, observe: [], paused: false, paused_by: '', counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 1 } }], { updatedAt: at });
    client.setQueryData(keys.problemsAll, [problem], { updatedAt: at });
    client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    render(<QueryClientProvider client={client}><MemoryRouter><Overview /></MemoryRouter></QueryClientProvider>);
    void client.refetchQueries({ queryKey: keys.problemsAll });

    await waitFor(() => expect(screen.getByText('Overview access denied')).toBeTruthy());
    expect(screen.queryByText('Blocked: stale task')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Go to first item' })).toBeNull();
  });

  it('waits for pending approvals before saying nothing needs attention', async () => {
    let resolveProblems!: (response: Response) => void;
    const problemsResponse = new Promise<Response>((resolve) => {
      resolveProblems = resolve;
    });
    let resolveApprovals!: (response: Response) => void;
    const approvalsResponse = new Promise<Response>((resolve) => {
      resolveApprovals = resolve;
    });
    const project: ProjectView = {
      name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default',
      deploy: null, observe: [], paused: false, paused_by: '',
      counts: { queued: 0, running: 0, review: 0, awaiting_approval: 1, blocked: 0 },
    };
    const approval: Approval = {
      id: 'a1', task_id: 't1', project: 'alpha', kind: 'merge', title: 'Ship the change', reason: 'Ready',
      status: 'pending', created_at: new Date().toISOString(),
    };
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/approvals?')) return approvalsResponse;
      if (path.includes('/problems')) return problemsResponse;
      const body = path.includes('/projects')
        ? [project]
        : path.includes('/control')
          ? { paused: false, pause: null }
          : path.includes('/stats')
            ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 }
            : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    show(() => {});

    expect(await screen.findByText('Loading…')).toBeTruthy();
    expect(screen.queryByText('Nothing needs you')).toBeNull();
    resolveApprovals(new Response(JSON.stringify([approval]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Merge approval: Ship the change' })).toBeTruthy());
    await waitFor(() => expect(screen.queryByText('Nothing needs you')).toBeNull());
    expect(screen.queryByText('1 thing needs you')).toBeNull();
    expect(screen.getByText('Loading…')).toBeTruthy();
    resolveProblems(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    expect(await screen.findByText('1 thing needs you')).toBeTruthy();
    expect(screen.getByText(/Merge approval on alpha, asked/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Merge approval: Ship the change' })).toBeTruthy();
  });
});
