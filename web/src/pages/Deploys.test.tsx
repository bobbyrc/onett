// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Deployment } from '../types';

const api = vi.hoisted(() => ({ listDeployments: vi.fn() }));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
import { Deploys } from './Deploys';

const row = (overrides: Partial<Deployment>): Deployment => ({
  id: 'dep1', project: 'onett', ref: '1234567890abcdef', provider_id: 'local', state: 'healthy',
  started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...overrides,
});

function renderPage(rows: Deployment[]) {
  api.listDeployments.mockResolvedValue(rows);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/deploys']}>
        <Routes><Route path="/deploys" element={<Deploys />} /><Route path="/tasks/:id" element={<div>Task page</div>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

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
