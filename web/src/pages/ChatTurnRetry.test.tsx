// @vitest-environment jsdom
// Try again on a stopped orchestrator turn: who sees it, when it is disabled, and what a click sends.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../types';

const api = vi.hoisted(() => ({
  listConversations: vi.fn(),
  listAgentConversations: vi.fn(),
  getConversation: vi.fn(),
  getConversationSettings: vi.fn(),
  listTasks: vi.fn(),
  getConfig: vi.fn(),
  getRun: vi.fn(),
  getRunLogs: vi.fn(),
  getStats: vi.fn(),
  retryConversation: vi.fn(),
}));
const can = vi.hoisted(() => ({ operate: true }));

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => can.operate }));

import { Chat } from './Chat';

const BASE: Conversation = { id: 'c1', title: 'T', busy: false, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const MESSAGES = [
  { id: 'u', conversation_id: 'c1', role: 'user', text: 'do it', run_id: 'r1', created_at: '2026-01-01T00:00:00Z' },
  { id: 'a', conversation_id: 'c1', role: 'assistant', kind: 'turn_error', text: 'I could not start: boom', run_id: 'r1', created_at: '2026-01-01T00:00:05Z' },
];
const RUN = { id: 'r1', harness: 'claude', status: 'failed', error: 'agent exited with code 1', started_at: '2026-01-01T00:00:00Z', ended_at: '2026-01-01T00:00:05Z' };

beforeEach(() => {
  vi.clearAllMocks();
  can.operate = true;
  window.localStorage.clear();
  api.listConversations.mockResolvedValue([BASE]);
  api.listAgentConversations.mockResolvedValue([]);
  api.listTasks.mockResolvedValue([]);
  api.getConfig.mockResolvedValue({});
  api.getRun.mockResolvedValue(RUN);
  api.getRunLogs.mockResolvedValue({ lines: [], next: 0 });
  api.getStats.mockResolvedValue({ holds: [] });
  api.getConversationSettings.mockResolvedValue({ settings: {}, defaults: {}, harness: 'claude', choices: { models: [], efforts: [], permission_modes: [] } });
  api.retryConversation.mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

function open(conv: Conversation = BASE) {
  api.getConversation.mockResolvedValue({ conversation: conv, messages: MESSAGES });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/chat/c1']}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Try again', () => {
  it('shows the note, no Run ended line, and POSTs one retry per click', async () => {
    open();
    const button = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('The orchestrator stopped with an error.')).toBeTruthy();
    expect(screen.queryByText(/Run ended/)).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(api.retryConversation).toHaveBeenCalledTimes(1));
    expect(api.retryConversation).toHaveBeenCalledWith('c1');
  });

  it('is absent for a viewer', async () => {
    can.operate = false;
    open();
    await screen.findByText('The orchestrator stopped with an error.');
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();
  });

  it('is absent while a run is live', async () => {
    open({ ...BASE, busy: true, active_run_id: 'r2' });
    await screen.findByText('The orchestrator stopped with an error.');
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();
  });

  it('is disabled during a hold, says when it lifts, and the composer says why', async () => {
    const until = new Date(Date.now() + 3600_000).toISOString();
    api.getStats.mockResolvedValue({ holds: [{ harness: 'claude', until, hits: 1 }] });
    open();
    const button = await screen.findByRole('button', { name: /^Try again at \d\d:\d\d$/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText(/claude is rate limited until \d\d:\d\d, so the orchestrator can't reply before then\./)).toBeTruthy();
    fireEvent.click(button);
    expect(api.retryConversation).not.toHaveBeenCalled();
  });

  it('shows the server reason when the retry fails', async () => {
    api.retryConversation.mockRejectedValue(new Error('A turn is running'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('A turn is running')).toBeTruthy();
  });
});
