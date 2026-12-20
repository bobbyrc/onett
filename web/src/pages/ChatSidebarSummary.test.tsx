// @vitest-environment jsdom
// The conversation list opens with a count of what is working and what needs a person.
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listConversations: vi.fn(),
  listAgentConversations: vi.fn(),
  listTasks: vi.fn(),
  getConfig: vi.fn(),
  getNewConversationSettings: vi.fn(),
}));

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

import { Chat } from './Chat';

const conv = (id: string, title: string, extra: object = {}) => ({
  id,
  title,
  busy: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...extra,
});
const agent = (task_id: string, title: string, extra: object = {}) => ({
  task_id,
  title,
  project: 'p',
  role: 'implementer',
  task_status: 'running',
  live: false,
  closed: false,
  updated_at: '2026-01-01T00:00:00Z',
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.getConfig.mockResolvedValue({});
  api.getNewConversationSettings.mockResolvedValue({ settings: {}, defaults: {}, harness: 'claude', choices: { models: [], efforts: [], permission_modes: [] } });
});
afterEach(cleanup);

function renderChat() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route path="/chat" element={<Chat />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('counts what is working and what needs you', async () => {
  api.listConversations.mockResolvedValue([
    conv('a', 'Row busy', { busy: true }),
    conv('b', 'Row rate limited', { last_turn: { run_id: 'r', status: 'failed', rate_limited: true } }),
    conv('c', 'Row failed', { last_turn: { run_id: 'r', status: 'failed', rate_limited: false } }),
    conv('d', 'Row queued', { queued: 2 }),
    conv('e', 'Row idle'),
  ]);
  api.listAgentConversations.mockResolvedValue([
    agent('t1', 'Agent live', { task_status: 'running', live: true }),
    agent('t2', 'Agent approval', { task_status: 'awaiting_approval' }),
    agent('t3', 'Agent blocked', { task_status: 'blocked' }),
    agent('t4', 'Agent failed', { task_status: 'failed' }),
    agent('t5', 'Agent idle', { task_status: 'running' }),
  ]);
  api.listTasks.mockResolvedValue([]);
  const { container } = renderChat();
  await screen.findByText('Row idle');
  // Working: one busy row and one live agent. Need you: three rows (rate limited, failed, queued)
  // and three agents (waiting for approval, blocked, failed).
  expect(container.querySelector('.conv-summary')).not.toBeNull();
  expect(container.querySelector('.conv-sum-run')?.textContent).toBe('2 working');
  expect(container.querySelector('.conv-sum-call')?.textContent).toBe('6 need you');
});

it('shows no summary when every conversation is idle', async () => {
  api.listConversations.mockResolvedValue([conv('a', 'Idle one'), conv('b', 'Idle two')]);
  api.listAgentConversations.mockResolvedValue([agent('t1', 'Done agent', { task_status: 'done' })]);
  api.listTasks.mockResolvedValue([]);
  const { container } = renderChat();
  await screen.findByText('Idle one');
  expect(container.querySelector('.conv-summary')).toBeNull();
});
