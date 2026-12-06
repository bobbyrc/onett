// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Approval, ProjectView } from '../types';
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
    let offline = true;
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      if (offline) return Promise.reject(new TypeError('Failed to fetch'));
      const path = String(input);
      const body = path.includes('/projects') ? [] : path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    // Always in the past (a fixed clock time is in the future when CI runs early in the day, and
    // react-query then treats the data as fresh and never refetches).
    const at = Date.now() - 5 * 60_000;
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
    await waitFor(() => expect(screen.getByText('Overview may be out of date')).toBeTruthy());
    expect(screen.getByText(/Last checked successfully at/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('Cannot reach onett')).toBeNull();
    offline = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No projects yet')).toBeTruthy();
    expect(screen.queryByText('Overview may be out of date')).toBeNull();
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
    await waitFor(() => expect(screen.getByText('Overview may be out of date')).toBeTruthy());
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

    await waitFor(() => expect(screen.getByText('Overview access denied')).toBeTruthy());
    expect(screen.getByText(/Ask an owner to check your access/)).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText('Finish setting up onett')).toBeNull();
    expect(screen.queryByText('Project activity appears here after you add a project.')).toBeNull();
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

    expect(await screen.findByText('Checking what needs you…')).toBeTruthy();
    expect(screen.queryByText('Nothing needs you')).toBeNull();
    resolveApprovals(new Response(JSON.stringify([approval]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Merge approval: Ship the change' })).toBeTruthy());
    await waitFor(() => expect(screen.queryByText('Nothing needs you')).toBeNull());
    expect(screen.queryByText('1 thing needs you')).toBeNull();
    expect(screen.getByText('Checking what needs you…')).toBeTruthy();
    resolveProblems(new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    expect(await screen.findByText('1 thing needs you')).toBeTruthy();
    expect(screen.getByText(/Merge approval on alpha, asked/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Merge approval: Ship the change' })).toBeTruthy();
  });

  it('keeps the initial error and retry button visible while a retry is pending', async () => {
    let reject = true;
    let finishRetry!: (response: Response) => void;
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (reject) return Promise.reject(new TypeError('Failed to fetch'));
      if (path.includes('/projects')) return new Promise<Response>((resolve) => { finishRetry = resolve; });
      return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    show(() => {});
    expect(await screen.findByText('Cannot reach onett')).toBeTruthy();
    reject = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeTruthy();
    expect(screen.getByText('Cannot reach onett')).toBeTruthy();
    finishRetry(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    expect(await screen.findByText('No projects yet')).toBeTruthy();
  });

  it('keeps the stale alert while a retry confirms an empty project list before other reads settle', async () => {
    let phase = 0;
    let finishProblems!: (response: Response) => void;
    let finishApprovals!: (response: Response) => void;
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (phase === 0 && /\/(projects|problems|approvals)(\?|$)/.test(path)) return Promise.resolve(new Response('unavailable', { status: 500 }));
      if (path.includes('/projects')) return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
      if (path.includes('/problems')) return new Promise<Response>((resolve) => { finishProblems = resolve; });
      if (path.includes('/approvals?')) return new Promise<Response>((resolve) => { finishApprovals = resolve; });
      const body = path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const at = Date.now() - 5 * 60_000;
    const project: ProjectView = {
      name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default',
      deploy: null, observe: [], paused: false, paused_by: '',
      counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
    };
    client.setQueryData(keys.projectsAll, [project], { updatedAt: at });
    client.setQueryData(keys.problemsAll, [], { updatedAt: at });
    client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    client.setQueryData(keys.stats, { tasks_by_status: {}, active_runs: 0, approvals_pending: 0, cost_today_usd: 0, subscription_cost_today_usd: 0, paused: false, pause: null, preflight: [], holds: [], owner_unreachable: false, blocked_goals: [] });
    render(<QueryClientProvider client={client}><MemoryRouter><Overview /></MemoryRouter></QueryClientProvider>);
    void client.refetchQueries({ queryKey: keys.projectsAll });
    void client.refetchQueries({ queryKey: keys.problemsAll });
    void client.refetchQueries({ queryKey: keys.approvalList('pending') });
    await waitFor(() => expect(screen.getByText('Overview may be out of date')).toBeTruthy());
    phase = 1;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeTruthy();
    expect(screen.getByText('Overview may be out of date')).toBeTruthy();
    expect(screen.getByText(/Last checked successfully at/)).toBeTruthy();
    expect(screen.queryByText('No projects yet')).toBeNull();
    finishProblems(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    finishApprovals(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    expect(await screen.findByText('No projects yet')).toBeTruthy();
  });

  it('keeps confirmed empty setup copy while attention reads are pending or fail', async () => {
    let resolveApprovals!: (response: Response) => void;
    const approvalsResponse = new Promise<Response>((resolve) => { resolveApprovals = resolve; });
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/approvals?')) return approvalsResponse;
      if (path.includes('/problems')) return Promise.resolve(new Response('failure', { status: 500 }));
      const body = path.includes('/projects') ? [] : path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    show(() => {});
    expect(await screen.findByText('No projects yet')).toBeTruthy();
    expect(screen.getByText('Project activity appears here after you add a project.')).toBeTruthy();
    expect(screen.queryByText('Checking what needs you…')).toBeNull();
    resolveApprovals(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  });
});
