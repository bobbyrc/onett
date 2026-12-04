// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deployment } from '../types';
import { ApiError } from '../api';
import { keys } from '../keys';
import { getAuthSessionGeneration, loadAuthState, signIn, UNAUTHORIZED_EVENT } from '../auth';

const api = vi.hoisted(() => ({
  listDeployments: vi.fn(),
  listProjects: vi.fn(),
  realListDeployments: undefined as unknown as typeof import('../api').listDeployments,
}));
vi.mock('../api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api')>();
  api.realListDeployments = original.listDeployments;
  return { ...original, listDeployments: api.listDeployments, listProjects: api.listProjects };
});
import { Deploys } from './Deploys';
import { useMe } from '../auth';

const row = (overrides: Partial<Deployment>): Deployment => ({
  id: 'dep1', project: 'onett', ref: '1234567890abcdef', provider_id: 'local', state: 'healthy',
  started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...overrides,
});

const pageKey = (project: string, account = '') => keys.deploymentPageList({ project, ...(account ? { account } : {}), session: getAuthSessionGeneration() });

function renderPage(rows: Deployment[]) {
  api.listDeployments.mockResolvedValue(rows);
  api.listProjects.mockResolvedValue([{ name: 'onett', repo: 'bobbyrc/onett' }]);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/deploys']}>
        <Routes><Route path="/deploys" element={<Deploys />} /><Route path="/tasks/:id" element={<div>Task page</div>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { onlineManager.setOnline(true); window.dispatchEvent(new Event(UNAUTHORIZED_EVENT)); api.listProjects.mockResolvedValue([]); });
afterEach(() => { cleanup(); onlineManager.setOnline(true); vi.resetAllMocks(); vi.unstubAllGlobals(); });

describe('Deploys loading and errors', () => {
  it('shows loading then the all-projects empty state', async () => {
    let resolve!: (rows: Deployment[]) => void;
    api.listDeployments.mockReturnValue(new Promise<Deployment[]>((done) => { resolve = done; }));
    renderPage([]);
    expect(screen.getByRole('status')).toHaveTextContent('Loading deploys…');
    resolve([]);
    expect(await screen.findByText('No deploys recorded yet.')).toBeInTheDocument();
  });

  it('shows the filtered empty message and can show all projects', async () => {
    api.listDeployments.mockResolvedValue([]);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/deploys?project=onett']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText(/No deploys recorded for this project\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(await screen.findByText('No deploys recorded yet.')).toBeInTheDocument();
  });

  it('offers retry for network errors', async () => {
    api.listDeployments.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce([row({})]);
    renderPage([]);
    expect(await screen.findByText('Cannot reach onett.')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    expect(await screen.findByText('healthy')).toBeInTheDocument();
  });

  it('shows a reachable-again prompt while the initial request is paused offline', async () => {
    onlineManager.setOnline(false);
    api.listDeployments.mockResolvedValue([row({})]);
    renderPage([]);
    expect(await screen.findByText('Cannot reach onett.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Loading deploys…')).not.toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    api.listDeployments.mockResolvedValue([row({})]);
    onlineManager.setOnline(true);
    expect(await screen.findByText('healthy')).toBeInTheDocument();
  });

  it('keeps cached rows visible and explains a background request paused offline', async () => {
    api.listDeployments.mockResolvedValueOnce([row({})]).mockResolvedValue([row({ state: 'deploying' })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('healthy')).toBeInTheDocument();
    onlineManager.setOnline(false);
    void client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('Cannot reach onett.')).toBeInTheDocument();
    expect(screen.getByText('Showing the last loaded results.')).toBeInTheDocument();
    expect(screen.getByText('healthy')).toBeInTheDocument();
    onlineManager.setOnline(true);
  });

  it('keeps the last successful rows visible after a network refresh failure', async () => {
    api.listDeployments.mockResolvedValueOnce([row({})]).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    api.listProjects.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('healthy')).toBeInTheDocument();
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('Showing the last loaded results.')).toBeInTheDocument();
    expect(screen.getByText('healthy')).toBeInTheDocument();
  });

  it('does not show cached deployment rows after access is denied', async () => {
    api.listDeployments.mockRejectedValueOnce(new ApiError(403, 'forbidden'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(pageKey(''), { kind: 'rows', rows: [row({})] }, { updatedAt: 0 });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
  });

  it('clears cached rows across project filters when access is denied', async () => {
    api.listDeployments.mockRejectedValueOnce(new ApiError(403, 'forbidden')).mockRejectedValue(new TypeError('Failed to fetch'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(pageKey('onett'), { kind: 'rows', rows: [row({})] }, { updatedAt: 0 });
    client.setQueryData(pageKey(''), { kind: 'rows', rows: [row({ id: 'other' })] });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(client.getQueryData(pageKey('onett'))).toEqual({ kind: 'denied' });
    expect(client.getQueryData(pageKey(''))).toEqual({ kind: 'denied' });
    cleanup();
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys?project=onett']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View release log' })).not.toBeInTheDocument();
  });

  it('keeps account-wide denial visible on an uncached filter when its request fails offline', async () => {
    api.listDeployments.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
      .mockRejectedValue(new TypeError('Failed to fetch'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    view.unmount();
    onlineManager.setOnline(false);
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys?project=onett']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByText('Cannot reach onett.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View release log' })).not.toBeInTheDocument();
    onlineManager.setOnline(true);
  });

  it('uses current session access after another filter succeeds, while hiding a denied filter offline', async () => {
    api.listDeployments.mockImplementation(({ project }: { project: string }) => {
      if (!project) return Promise.reject(new ApiError(403, 'forbidden'));
      if (project === 'onett') return Promise.resolve([row({ id: 'fresh', log: 'fresh log' })]);
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function SwitchProject() {
      const navigate = useNavigate();
      return <><Deploys /><button onClick={() => navigate('/deploys?project=onett')}>Onett</button><button onClick={() => navigate('/deploys')}>All projects</button></>;
    }
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<SwitchProject />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Onett' }));
    expect(await screen.findByText('healthy')).toBeInTheDocument();
    expect(screen.queryByText('You don’t have access to deploys.')).not.toBeInTheDocument();

    onlineManager.setOnline(false);
    fireEvent.click(screen.getByRole('button', { name: 'All projects' }));
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('Cannot reach onett.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('You don’t have access to deploys.')).not.toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expect(screen.queryByText('fresh log')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View release log' })).not.toBeInTheDocument();

    api.listDeployments.mockResolvedValue([row({ id: 'recovered' })]);
    onlineManager.setOnline(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('healthy')).toBeInTheDocument();
    expect(screen.queryByText('Cannot reach onett.')).not.toBeInTheDocument();
    view.unmount();
  });

  it('shows a selected filter failure after access recovers on another filter', async () => {
    let resolveOnett!: (rows: Deployment[]) => void;
    let allRequests = 0;
    api.listDeployments.mockImplementation(({ project }: { project: string }) => {
      if (!project) return Promise.reject(++allRequests === 1 ? new ApiError(403, 'forbidden') : new ApiError(500, 'boom'));
      if (project === 'onett') return new Promise<Deployment[]>((resolve) => { resolveOnett = resolve; });
      return Promise.reject(new ApiError(500, 'boom'));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function SwitchProject() {
      const navigate = useNavigate();
      return <><Deploys /><button onClick={() => navigate('/deploys?project=onett')}>Onett</button><button onClick={() => navigate('/deploys?project=other')}>Other</button><button onClick={() => navigate('/deploys')}>All projects</button></>;
    }
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<SwitchProject />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    await waitFor(() => expect(api.listDeployments).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Onett' }));
    await waitFor(() => expect(resolveOnett).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'All projects' }));
    await waitFor(() => expect(api.listDeployments).toHaveBeenCalledTimes(4));
    expect(screen.getByText('You don’t have access to deploys.')).toBeInTheDocument();
    resolveOnett([row({ id: 'fresh', state: 'deploying' })]);
    await waitFor(() => expect(client.getQueryData(['deployments', 'denial', '', getAuthSessionGeneration()])).toEqual({ epoch: 1, denied: false }));
    expect(await screen.findByText('Could not load deploys.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('You don’t have access to deploys.')).not.toBeInTheDocument();
    view.unmount();
  });

  it('shows retry after an obsolete completion settles a filter following recovery', async () => {
    let resolveAll!: (rows: Deployment[]) => void;
    let chooseProject!: (project: string) => void;
    let allCalls = 0;
    api.listDeployments.mockImplementation(({ project }: { project: string }) => {
      if (project === '' && allCalls++ === 0) return new Promise<Deployment[]>((resolve) => { resolveAll = resolve; });
      if (project === '') return Promise.resolve([row({ id: 'current', state: 'healthy' })]);
      if (project === 'denied') return Promise.reject(new ApiError(403, 'forbidden'));
      if (project === 'recovered') return Promise.resolve([row({ id: 'fresh', state: 'deploying' })]);
      return Promise.resolve([row({ id: 'current', state: 'healthy' })]);
    });
    api.listProjects.mockResolvedValue([{ name: 'denied', repo: 'owner/denied' }, { name: 'recovered', repo: 'owner/recovered' }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function SwitchProject() {
      const navigate = useNavigate();
      chooseProject = (project) => navigate(project ? `/deploys?project=${project}` : '/deploys');
      return <Deploys />;
    }
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<SwitchProject />} /></Routes></MemoryRouter></QueryClientProvider>);
    await waitFor(() => expect(resolveAll).toBeDefined());
    act(() => chooseProject('denied'));
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    act(() => chooseProject('recovered'));
    expect(await screen.findByText('deploying')).toBeInTheDocument();
    act(() => chooseProject(''));
    act(() => resolveAll([row({ id: 'stale', state: 'failed', log: 'stale private log' })]));
    expect(await screen.findByText('Could not load deploys.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expect(screen.queryByText('failed')).not.toBeInTheDocument();
    expect(screen.queryByText('stale private log')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('healthy')).toBeInTheDocument();
  });

  it('keeps account denial after inactive list queries are evicted', async () => {
    api.listDeployments.mockRejectedValueOnce(new ApiError(403, 'forbidden'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    view.unmount();
    client.removeQueries({ queryKey: ['deployments', 'page'] });
    expect(client.getQueryCache().find({ queryKey: ['deployments', 'denial', '', getAuthSessionGeneration()] })?.gcTime).toBe(Infinity);
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys?project=uncached']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByText('Cannot reach onett.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('does not let a request started before denial restore rows when it finishes late', async () => {
    let resolveAll!: (rows: Deployment[]) => void;
    let chooseProject!: () => void;
    api.listDeployments.mockImplementation(({ project }: { project: string }) => {
      if (!project) return new Promise<Deployment[]>((resolve) => { resolveAll = resolve; });
      return Promise.reject(new ApiError(403, 'forbidden'));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function SwitchProject() {
      const navigate = useNavigate();
      chooseProject = () => navigate('/deploys?project=onett');
      return <Deploys />;
    }
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<SwitchProject />} /></Routes><button onClick={() => chooseProject()}>Switch</button></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    resolveAll([row({})]);
    await waitFor(() => expect(client.getQueryData(pageKey(''))).toEqual({ kind: 'superseded' }));
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('ignores a late 403 from a previous same-username session', async () => {
    const user = { username: 'owner', role: 'owner', created_at: '', updated_at: '' };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      return new Response(JSON.stringify(path.endsWith('/auth/state')
        ? { setup_required: false, user }
        : user), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    await loadAuthState();
    let rejectOld!: (error: ApiError) => void;
    let markOldSettled!: () => void;
    const oldRequestSettled = new Promise<void>((resolve) => { markOldSettled = resolve; });
    api.listDeployments.mockImplementationOnce(() => new Promise<Deployment[]>((_resolve, reject) => { rejectOld = reject; }).finally(markOldSettled))
      .mockResolvedValue([row({ id: 'fresh', state: 'deploying', log: 'fresh log' })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    await waitFor(() => expect(api.listDeployments).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    await signIn('owner', 'password');
    await waitFor(() => expect(api.listDeployments).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/deploying/i)).toBeInTheDocument();
    act(() => rejectOld(new ApiError(403, 'forbidden')));
    await oldRequestSettled;
    await waitFor(() => expect(client.getQueryCache().find({ queryKey: pageKey('', 'owner') })?.state.fetchStatus).toBe('idle'));
    await waitFor(() => expect(client.getQueryData(pageKey('', 'owner'))).toMatchObject({ kind: 'rows', rows: [{ id: 'fresh' }] }));
    expect(screen.getByText(/deploying/i)).toBeInTheDocument();
    expect(screen.queryByText('You don’t have access to deploys.')).not.toBeInTheDocument();
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  });

  it('advances the denial generation for every 403 while another filter request is in flight', async () => {
    let resolveOnett!: (rows: Deployment[]) => void;
    let call = 0;
    api.listDeployments.mockImplementation(({ project }: { project: string }) => {
      if (project === 'slow') return new Promise<Deployment[]>((resolve) => { resolveOnett = resolve; });
      call++;
      return Promise.reject(new ApiError(403, 'forbidden'));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function SwitchProject() {
      const navigate = useNavigate();
      return <><Deploys /><button onClick={() => navigate('/deploys?project=slow')}>Switch</button></>;
    }
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<SwitchProject />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
    await waitFor(() => expect(resolveOnett).toBeDefined());
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(call).toBe(2);
    resolveOnett([row({ log: 'stale private log' })]);
    await waitFor(() => expect(client.getQueryData(pageKey('slow'))).toEqual({ kind: 'superseded' }));

    expect(client.getQueryData(['deployments', 'denial', '', getAuthSessionGeneration()])).toEqual({ epoch: 2, denied: true });
    expect(client.getQueryData(pageKey('slow'))).toEqual({ kind: 'superseded' });
    expect(screen.getByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expect(screen.queryByText('stale private log')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View release log' })).not.toBeInTheDocument();
    view.unmount();
  });

  it('does not reuse deployment data cached for another account', async () => {
    api.listDeployments.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(pageKey('', 'another-user'), { kind: 'rows', rows: [row({})] });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('No deploys recorded yet.')).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
  });

  it('does not reuse deployment rows cached for another project filter', async () => {
    api.listDeployments.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(pageKey(''), { kind: 'rows', rows: [row({})] });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys?project=onett']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText(/No deploys recorded for this project\./)).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
  });

  it('keeps rows and an open log hidden after denial until an authorized response succeeds', async () => {
    api.listDeployments.mockResolvedValueOnce([row({ log: 'private log' })])
      .mockRejectedValueOnce(new ApiError(403, 'forbidden'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue([row({ id: 'fresh', ref: 'freshref123456', state: 'deploying', log: 'fresh log' })]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('healthy')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View release log' }));
    expect(await screen.findByText('private log')).toBeInTheDocument();
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await client.refetchQueries({ queryKey: pageKey('') });
    await waitFor(() => expect(api.listDeployments).toHaveBeenCalledTimes(3));
    expect(screen.getByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    view.unmount();
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View release log' })).not.toBeInTheDocument();
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(api.listDeployments).toHaveBeenCalledTimes(5);
    expect(client.getQueryData(['deployments', 'denial', '', getAuthSessionGeneration()])).toEqual({ epoch: 1, denied: false });
    expect(client.getQueryData<{ kind: string; rows?: Deployment[] }>(pageKey(''))?.rows?.[0]?.id).toBe('fresh');
    expect(await screen.findByText('deploying')).toBeInTheDocument();
    expect(screen.queryByText('You don’t have access to deploys.')).not.toBeInTheDocument();
    expect(screen.queryByText('private log')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View release log' }));
    expect(await screen.findByText('fresh log')).toBeInTheDocument();
  });

  it('does not show the empty sheet when an empty list refresh fails', async () => {
    api.listDeployments.mockResolvedValueOnce([]).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('No deploys recorded yet.')).toBeInTheDocument();
    await client.refetchQueries({ queryKey: pageKey('') });
    expect(await screen.findByText('Cannot reach onett.')).toBeInTheDocument();
    expect(screen.queryByText('No deploys recorded yet.')).not.toBeInTheDocument();
  });

  it('shows server errors and suppresses 403 rows and retry', async () => {
    api.listDeployments.mockRejectedValueOnce(new ApiError(500, 'boom'));
    api.listProjects.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('Could not load deploys.')).toBeInTheDocument();
    cleanup();
    api.listDeployments.mockRejectedValueOnce(new ApiError(403, 'forbidden'));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('You don’t have access to deploys.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('leaves 401 handling to the app sign-in flow', async () => {
    const user = { username: 'owner', role: 'owner', created_at: '', updated_at: '' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path.endsWith('/auth/state')) return new Response(JSON.stringify({ setup_required: false, user }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (path.endsWith('/deployments')) return new Response('{"error":"unauthorized"}', { status: 401, headers: { 'Content-Type': 'application/json' } });
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    await loadAuthState();
    api.listDeployments.mockImplementation(api.realListDeployments);
    function AuthBoundary() {
      return useMe() ? <Deploys /> : <p>Sign in</p>;
    }
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/deploys']}><Routes><Route path="/deploys" element={<AuthBoundary />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('Sign in')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/deployments?limit=200', expect.objectContaining({ method: 'GET' }));
    expect(screen.queryByText('Could not load deploys.')).not.toBeInTheDocument();
    expect(screen.queryByText('You don’t have access to deploys.')).not.toBeInTheDocument();
  });

  it('keeps deployment rows usable when project choices fail and retry independently', async () => {
    api.listDeployments.mockResolvedValue([row({})]);
    api.listProjects.mockRejectedValueOnce(new ApiError(500, 'projects down')).mockResolvedValueOnce([{ name: 'onett', repo: 'bobbyrc/onett' }]);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/deploys?project=onett']}><Routes><Route path="/deploys" element={<Deploys />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('Could not load projects.')).toBeInTheDocument();
    expect(await screen.findByText('healthy')).toBeInTheDocument();
    expect(screen.getByLabelText('Project')).toHaveValue('onett');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(api.listProjects).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('Project')).toHaveValue('onett');
  });
});

describe('Deploys outcomes', () => {
  it('groups the rollback outcome, recorded reason and current destinations', async () => {
    renderPage([row({ state: 'rolled_back', notes: 'Health check failed; rollback diagnostic: service did not stop.', incident_task_id: 'task-incident', task_id: 'task-merged', log: 'release log' })]);
    const outcome = await screen.findByText('Previous release restored.');
    const cell = outcome.closest('td')!;
    expect(cell).toHaveTextContent('rolled back');
    expect(cell).toHaveTextContent('Health check failed; rollback diagnostic: service did not stop.');
    expect(screen.getByRole('link', { name: 'Open merged task' })).toHaveAttribute('href', '/tasks/task-merged');
    expect(screen.getByRole('link', { name: 'Open incident task' })).toHaveAttribute('href', '/tasks/task-incident');
    expect([...cell.querySelectorAll('button, a')].map((el) => el.textContent)).toEqual([
      'View release log', 'Open incident task', 'Open merged task',
    ]);
    expect(screen.queryByText('No linked task or release log recorded.')).not.toBeInTheDocument();
    const log = screen.getByRole('button', { name: 'View release log' });
    log.focus(); fireEvent.click(log);
    expect(await screen.findByRole('dialog', { name: 'Release 1234567 log' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(log);
  });

  it('keeps healthy status and explains failure rows without notes or destinations', async () => {
    renderPage([
      row({ id: 'healthy', ref: 'abcdef123456', state: 'healthy', log: 'ok' }),
      row({ id: 'failed', ref: 'fedcba654321', state: 'failed' }),
    ]);
    expect(await screen.findByText('healthy')).toBeTruthy();
    const healthy = screen.getByText('healthy').closest('tr')!;
    expect(healthy).toHaveTextContent('View release log');
    expect(healthy).not.toHaveTextContent('No failure details recorded.');
    const failed = screen.getByText('failed').closest('tr')!;
    expect(failed).toHaveTextContent('No failure details recorded.');
    expect(failed).toHaveTextContent('No linked task or release log recorded.');
  });

  it('shows a failed outcome with its reason and rollback diagnostic', async () => {
    renderPage([row({
      state: 'failed',
      notes: 'Health check failed; rollback diagnostic: service did not stop.',
      task_id: 'task-merged',
      log: 'release log',
    })]);
    const failed = (await screen.findByText('failed')).closest('tr')!;
    expect(failed).toHaveTextContent('Health check failed; rollback diagnostic: service did not stop.');
    expect(failed).toHaveTextContent('View release log');
    expect(failed).toHaveTextContent('Open merged task');
    expect(failed).not.toHaveTextContent('No failure details recorded.');
  });

  it('shows the missing-destination message only when no link or log exists', async () => {
    renderPage([row({ state: 'failed', incident_task_id: 'task-incident' })]);
    const failed = (await screen.findByText('failed')).closest('tr')!;
    expect(failed).toHaveTextContent('Open incident task');
    expect(failed).not.toHaveTextContent('No linked task or release log recorded.');
  });

  it('gives the Outcome label a fixed mobile content column', async () => {
    renderPage([row({ state: 'rolled_back', notes: 'Health check failed.' })]);
    const outcome = await screen.findByText('Previous release restored.');
    const cell = outcome.closest('td')!;
    expect(cell).toHaveAttribute('data-label', 'Outcome');
    expect(cell.querySelector('.deploy-outcome')).toBeInTheDocument();
  });
});
