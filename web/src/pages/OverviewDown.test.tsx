// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    expect(screen.getByText(/Activity/)).toBeTruthy();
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
    await waitFor(() => expect(screen.getByText(new RegExp(`Last checked successfully at ${since}\\.`))).toBeTruthy());
    expect(screen.getByText('Overview may be out of date')).toBeTruthy();
    expect(screen.queryByText('Nothing needs you')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('Cannot reach onett')).toBeNull();
  });

  it('retries required reads in place and restores the current verdict after success', async () => {
    let failRequiredReads = true;
    let holdRetry = false;
    const pending = new Map<string, (response: Response) => void>();
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      const required = /\/projects(?:\?|$)/.test(path) || path.includes('/problems') || path.includes('/approvals?');
      if (failRequiredReads && required) {
        return Promise.resolve(new Response('{"error":"server error"}', { status: 500 }));
      }
      if (holdRetry && required) {
        return new Promise<Response>((resolve) => pending.set(path, resolve));
      }
      const body = path.includes('/projects')
        ? [{ name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default', deploy: null, observe: [], paused: false, paused_by: '', counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 } }]
        : path.includes('/control')
          ? { paused: false, pause: null }
          : path.includes('/stats')
            ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 }
            : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    const at = Date.now() - 5 * 60_000;
    const blocked: Problem = {
      kind: 'blocked_tasks', project: 'alpha', key: 'blocked', title: 'A task is blocked', detail: 'The agent was denied.',
      count: 1, since: new Date(at - 60_000).toISOString(), tasks: [{ id: 't1', title: 'Fix the check', attempts: 1, max_attempts: 3 }],
    };
    const { container } = show((client) => {
      const project: ProjectView = {
        name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default',
        deploy: null, observe: [], paused: false, paused_by: '',
        counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
      };
      client.setQueryData(keys.projectsAll, [project], { updatedAt: at });
      client.setQueryData(keys.problemsAll, [blocked], { updatedAt: at });
      client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    });

    expect(await screen.findByText('Overview may be out of date')).toBeTruthy();
    expect(screen.queryByText('Nothing is running.')).toBeNull();
    failRequiredReads = false;
    holdRetry = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeTruthy();
    expect(screen.getByText('Overview may be out of date')).toBeTruthy();
    expect(container.querySelector('.ov-need-actions')?.childElementCount).toBe(0);
    await waitFor(() => expect(pending.size).toBe(3));
    await act(async () => {
      for (const [path, resolve] of pending) {
        const body = path.includes('/projects')
          ? [{ name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default', deploy: null, observe: [], paused: false, paused_by: '', counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 1 } }]
          : [];
        resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
    });
    expect(await screen.findByText('Nothing needs you')).toBeTruthy();
    expect(screen.queryByText('Overview may be out of date')).toBeNull();
  });

  it('keeps the initial failure and recovery action visible while a retry is pending', async () => {
    let initial = true;
    const pending = new Map<string, (response: Response) => void>();
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      const required = path.includes('/projects') || path.includes('/problems') || path.includes('/approvals?');
      if (required && initial) return Promise.reject(new TypeError('Failed to fetch'));
      if (required) {
        return new Promise<Response>((resolve) => {
          pending.set(path, resolve);
        });
      }
      const body = path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    show(() => {});

    expect(await screen.findByText('Cannot reach onett')).toBeTruthy();
    initial = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Cannot reach onett')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeTruthy();

    await waitFor(() => expect(pending.size).toBe(3));
    await act(async () => {
      for (const resolve of pending.values()) {
        const body: unknown[] = [];
        resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
    });
    expect(await screen.findByText('No projects yet')).toBeTruthy();
    expect(screen.queryByText('Cannot reach onett')).toBeNull();
  });

  it('allows recovery when a required read fails while another is still pending', async () => {
    let projectReads = 0;
    let problemReads = 0;
    const pendingProblems: Array<(response: Response) => void> = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes('/projects')) {
        projectReads += 1;
        if (projectReads === 1) return Promise.resolve(new Response('unavailable', { status: 500 }));
        return Promise.resolve(new Response(JSON.stringify([{ name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default', deploy: null, observe: [], paused: false, paused_by: '', counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 } }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (path.includes('/problems')) {
        problemReads += 1;
        return new Promise<Response>((resolve) => pendingProblems.push(resolve));
      }
      const body = path.includes('/control') ? { paused: false, pause: null } : path.includes('/stats') ? { tasks_by_status: {}, active_runs: 0, cost_today_usd: 0 } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    show(() => {});

    expect(await screen.findByText('Cannot reach onett')).toBeTruthy();
    await waitFor(() => expect(problemReads).toBe(1));
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeTruthy();
    await waitFor(() => expect(problemReads).toBe(2));
    await act(async () => pendingProblems[pendingProblems.length - 1](new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })));
    expect(await screen.findByText('Nothing needs you')).toBeTruthy();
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
    await waitFor(() => expect(screen.getByText('Overview may be out of date')).toBeTruthy());
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText('Finish setting up onett')).toBeNull();
    expect(screen.getByText('No projects were listed at the last successful check.')).toBeTruthy();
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
    expect(screen.getByText(/Your account can’t read the information/)).toBeTruthy();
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
});
