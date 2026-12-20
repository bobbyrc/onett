// @vitest-environment jsdom
// Tests for the Deploys page's in-flight list, its state chips and the failure track in the table.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deployment } from '../types';
import { UNAUTHORIZED_EVENT } from '../auth';

const api = vi.hoisted(() => ({
  listDeployments: vi.fn(),
  listProjects: vi.fn(),
}));
vi.mock('../api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api')>();
  return { ...original, listDeployments: api.listDeployments, listProjects: api.listProjects };
});
import { Deploys } from './Deploys';

const row = (overrides: Partial<Deployment>): Deployment => ({
  id: 'dep1', project: 'onett', ref: '1234567890abcdef', provider_id: 'local', state: 'healthy',
  started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...overrides,
});

function Where() {
  return <div data-testid="where">{useLocation().search}</div>;
}

function renderPage(rows: Deployment[], url = '/deploys') {
  api.listDeployments.mockResolvedValue(rows);
  api.listProjects.mockResolvedValue([{ name: 'onett', repo: 'bobbyrc/onett' }]);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/deploys" element={<><Deploys /><Where /></>} />
          <Route path="/tasks/:id" element={<div>Task page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { onlineManager.setOnline(true); window.dispatchEvent(new Event(UNAUTHORIZED_EVENT)); api.listProjects.mockResolvedValue([]); });
afterEach(() => { cleanup(); onlineManager.setOnline(true); vi.resetAllMocks(); vi.unstubAllGlobals(); });

describe('Deploys in-flight list', () => {
  it('shows a verifying release in the flight list with its stages, and keeps it out of the table', async () => {
    renderPage([row({ id: 'v', state: 'verifying', verifying_since: '2026-12-01T00:00:30Z' }), row({ id: 'h', ref: 'abcdef123456', state: 'healthy' })]);
    const flight = (await screen.findByRole('region', { name: 'In flight' }));
    expect(flight.querySelector('.deploy-flight')).toBeInTheDocument();
    const stages = within(flight).getByRole('list', { name: 'Stages of release 1234567' });
    expect(stages.tagName).toBe('OL');
    expect(within(stages).getByText('Health check')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).queryByText('1234567')).not.toBeInTheDocument();
    expect(within(table).getByText('abcdef1')).toBeInTheDocument();
    expect(flight.closest('table')).toBeNull();
  });

  it('shows the verdict sentence for the release in flight', async () => {
    renderPage([row({ state: 'deploying' })]);
    expect(await screen.findByText('1 release in flight')).toBeInTheDocument();
  });
});

describe('Deploys state chips', () => {
  const rows = () => [
    row({ id: 'v', state: 'verifying', verifying_since: '2026-12-01T00:00:30Z' }),
    row({ id: 'h', ref: 'abcdef123456', state: 'healthy' }),
    row({ id: 'f', ref: 'fedcba654321', state: 'failed' }),
  ];

  it('shows counts on each chip', async () => {
    renderPage(rows());
    expect(await screen.findByRole('button', { name: /^All/ })).toHaveTextContent('All 3');
    expect(screen.getByRole('button', { name: /^In flight/ })).toHaveTextContent('In flight 1');
    expect(screen.getByRole('button', { name: /^Failed or rolled back/ })).toHaveTextContent('Failed or rolled back 1');
  });

  it('In flight hides the table and sets the state in the URL', async () => {
    renderPage(rows());
    fireEvent.click(await screen.findByRole('button', { name: /^In flight/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('?state=flight');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'In flight' })).toBeInTheDocument();
  });

  it('shows the empty message for a stopped filter with nothing stopped, and Show all releases clears it', async () => {
    renderPage([row({ state: 'healthy' })], '/deploys?state=stopped');
    expect(await screen.findByText('No failed or rolled back releases.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all releases' }));
    expect(screen.getByTestId('where')).not.toHaveTextContent('state=');
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });
});

describe('Deploys failure track', () => {
  it('shows a failed release with a small track of where it stopped', async () => {
    renderPage([row({ state: 'failed' })]);
    const table = await screen.findByRole('table');
    const track = within(table).getByRole('list', { name: 'Where release 1234567 stopped' });
    expect(track).toHaveClass('ops-track-sm');
  });
});
