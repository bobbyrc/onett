// @vitest-environment jsdom
// The conversation list shows each title on one line and keeps the full title for hover.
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

const LONG = 'Please investigate why the nightly deploy of the staging environment keeps failing on main';
const conv = (id: string, title: string) => ({ id, title, busy: false, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });

beforeEach(() => {
  vi.clearAllMocks();
  api.listConversations.mockResolvedValue([conv('c1', LONG), conv('c2', '')]);
  api.listAgentConversations.mockResolvedValue([]);
  api.listTasks.mockResolvedValue([]);
  api.getConfig.mockResolvedValue({});
  api.getNewConversationSettings.mockResolvedValue({ settings: {}, defaults: {}, harness: 'claude', choices: { models: [], efforts: [], permission_modes: [] } });
});
afterEach(cleanup);

it('keeps the full title for hover on each list entry', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route path="/chat" element={<Chat />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const long = await screen.findByText(LONG);
  expect(long.getAttribute('title')).toBe(LONG);
  expect(screen.getByText('Untitled').getAttribute('title')).toBe('Untitled');
});

it('never renders a lamp without its word', async () => {
  const c = (id: string, extra: object) => ({ ...conv(id, `T ${id}`), ...extra });
  api.listConversations.mockResolvedValue([
    c('a', { busy: true }),
    c('b', { last_turn: { run_id: 'r', status: 'failed', rate_limited: true } }),
    c('d', { last_turn: { run_id: 'r', status: 'stalled', rate_limited: false } }),
    c('e', { queued: 2 }),
    c('f', { goal_id: 'g' }),
    c('g', { kind: 'trigger' }),
    c('h', { kind: 'operations' }),
    c('i', {}),
  ]);
  api.listAgentConversations.mockResolvedValue([
    { task_id: 't1', title: 'A', project: 'p', role: 'implementer', task_status: 'awaiting_approval', live: false, closed: false, updated_at: '2026-01-01T00:00:00Z' },
  ]);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route path="/chat" element={<Chat />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('T a');
  const lamps = container.querySelectorAll('.chat-lamp');
  expect(lamps.length).toBe(5); // four conversation rows and the agent
  for (const lamp of lamps) {
    const word = lamp.parentElement?.textContent ?? '';
    expect(word.trim().length).toBeGreaterThan(0);
  }
  expect(screen.getByText('working')).toBeTruthy();
  expect(screen.getByText('rate limited')).toBeTruthy();
  expect(screen.getByText('stopped with an error')).toBeTruthy();
  expect(screen.getByText('2 waiting to send')).toBeTruthy();
  expect(screen.getByText('waiting for you')).toBeTruthy();
  for (const w of ['goal', 'trigger', 'heartbeat']) expect(screen.getByText(w)).toBeTruthy();
});
