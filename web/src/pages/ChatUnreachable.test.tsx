// @vitest-environment jsdom
// When onett cannot be reached, Chat says so in plain words instead of the browser's "Failed to fetch";
// a refusal with a server reason keeps showing that reason.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../types';

const api = vi.hoisted(() => ({
  listConversations: vi.fn(),
  listAgentConversations: vi.fn(),
  getConversation: vi.fn(),
  listTasks: vi.fn(),
  getConfig: vi.fn(),
  sendMessage: vi.fn(),
  cancelRun: vi.fn(),
  getRun: vi.fn(),
}));

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

import { ApiError } from '../api';
import { Chat } from './Chat';

const CONV: Conversation = { id: 'c1', title: 'T', busy: false, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
let conv: Conversation;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  conv = CONV;
  api.listConversations.mockResolvedValue([CONV]);
  api.listAgentConversations.mockResolvedValue([]);
  api.listTasks.mockResolvedValue([]);
  api.getConfig.mockResolvedValue({});
  api.getRun.mockResolvedValue({ id: 'r1' });
  api.getConversation.mockImplementation(async () => ({ conversation: conv, messages: [] }));
  api.sendMessage.mockResolvedValue({});
  api.cancelRun.mockResolvedValue({});
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

function renderChat() {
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

const field = () => screen.findByLabelText('Message the orchestrator') as Promise<HTMLTextAreaElement>;

describe('chat when onett cannot be reached', () => {
  it('explains a failed send and keeps the draft', async () => {
    renderChat();
    const box = await field();
    fireEvent.change(box, { target: { value: 'hello' } });
    api.sendMessage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByText('Cannot reach onett. Your message is still in the box; send it again when onett is back.');
    expect(screen.queryByText('Failed to fetch')).toBeNull();
    expect(box.value).toBe('hello');
  });

  it('still shows the server reason for a 409', async () => {
    renderChat();
    const box = await field();
    fireEvent.change(box, { target: { value: 'hello' } });
    api.sendMessage.mockRejectedValueOnce(new ApiError(409, 'the conversation is closed'));
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByText('the conversation is closed');
  });

  it('explains a failed Stop', async () => {
    conv = { ...CONV, busy: true, active_run_id: 'r1' };
    api.cancelRun.mockRejectedValue(new TypeError('Failed to fetch'));
    renderChat();
    await field();
    const stops = await screen.findAllByRole('button', { name: 'Stop' });
    fireEvent.click(stops[stops.length - 1]);
    await screen.findByText('Cannot reach onett, so the turn was not stopped.');
  });

  it('shows a Cannot reach onett state with Retry when the conversation will not load', async () => {
    api.getConversation.mockRejectedValue(new TypeError('Failed to fetch'));
    renderChat();
    await screen.findByText('Cannot reach onett');
    screen.getByText('This conversation loads when onett answers again.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Failed to fetch')).toBeNull());
  });

  it('says Cannot reach onett. on the list error line', async () => {
    api.listConversations.mockRejectedValue(new TypeError('Failed to fetch'));
    renderChat();
    await screen.findByText('Cannot reach onett.');
    expect(screen.queryByText('Failed to fetch')).toBeNull();
  });
});
