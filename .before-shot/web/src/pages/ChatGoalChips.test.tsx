// @vitest-environment jsdom
// The chip under a turn that created a goal, and the goal link in a goal's own thread.
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Goal, GoalStatus } from '../types';

const api = vi.hoisted(() => ({
  listConversations: vi.fn(),
  listAgentConversations: vi.fn(),
  getConversation: vi.fn(),
  getConversationSettings: vi.fn(),
  listTasks: vi.fn(),
  listGoals: vi.fn(),
  getConfig: vi.fn(),
  getRun: vi.fn(),
  getRunLogs: vi.fn(),
  getStats: vi.fn(),
}));

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

import { Chat } from './Chat';

const T = '2026-01-01T00:00:00Z';
const CHAT: Conversation = { id: 'c1', title: 'Plan', busy: false, created_at: T, updated_at: T };
const MESSAGES = [
  { id: 'u', conversation_id: 'c1', role: 'user', text: 'make the UI feel finished', run_id: 'r1', created_at: T },
  { id: 'a', conversation_id: 'c1', role: 'assistant', text: 'Created the goal.', run_id: 'r1', created_at: T },
];
const goal = (status: GoalStatus): Goal => ({
  id: `g-${status}`,
  project: 'onett',
  title: `Goal ${status}`,
  body: '',
  status,
  conversation_id: `gc-${status}`,
  turns: 0,
  created_by_run: 'r1',
  created_at: T,
  updated_at: T,
});

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.listConversations.mockResolvedValue([CHAT]);
  api.listAgentConversations.mockResolvedValue([]);
  api.listTasks.mockResolvedValue([]);
  api.listGoals.mockResolvedValue([]);
  api.getConfig.mockResolvedValue({});
  api.getRun.mockResolvedValue({ id: 'r1', harness: 'claude', status: 'succeeded', started_at: T, ended_at: T });
  api.getRunLogs.mockResolvedValue({ lines: [], next: 0 });
  api.getStats.mockResolvedValue({ holds: [] });
  api.getConversationSettings.mockResolvedValue({ settings: {}, defaults: {}, harness: 'claude', choices: { models: [], efforts: [], permission_modes: [] } });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

function open(conv: Conversation, messages: unknown[]) {
  api.getConversation.mockResolvedValue({ conversation: conv, messages });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/chat/${conv.id}`]}>
        <Routes>
          <Route path="/chat/:id" element={<Chat />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('a goal chip under the turn that created the goal', () => {
  const cases: [GoalStatus, string, string][] = [
    ['active', 'chat-lamp-ok', 'active'],
    ['paused', 'chat-lamp-idle', 'paused'],
    ['blocked', 'chat-lamp-stop', 'blocked'],
    ['done', 'chat-lamp-done', 'done'],
  ];
  it.each(cases)('shows the %s goal with its lamp and word, and links to the goal and its conversation', async (status, lampClass, word) => {
    const g = goal(status);
    api.listGoals.mockResolvedValue([g, { ...goal('active'), id: 'other', created_by_run: 'r9', title: 'Elsewhere' }]);
    open(CHAT, MESSAGES);
    const title = await screen.findByText(`Goal: ${g.title}`);
    const chip = title.closest('.tr-chip') as HTMLElement;
    expect(chip.querySelector('.chat-lamp')?.classList.contains(lampClass)).toBe(true);
    expect(chip.querySelector('.chat-lamp')?.classList.contains('pulse')).toBe(false);
    expect(within(chip).getByText(`· ${word}`)).toBeTruthy();
    expect(within(chip).getByRole('link', { name: 'open goal' }).getAttribute('href')).toBe(`/goals/${g.id}`);
    expect(within(chip).getByRole('link', { name: 'conversation' }).getAttribute('href')).toBe(`/chat/${g.conversation_id}`);
    expect(screen.queryByText('Goal: Elsewhere')).toBeNull();
  });
});

describe('a goal conversation header', () => {
  it('links the goal in the sub line and on the phone row', async () => {
    const conv: Conversation = { ...CHAT, id: 'gc1', title: 'Make the UI finished', goal_id: 'g1' };
    open(conv, []);
    await screen.findAllByText('Make the UI finished');
    const links = (await screen.findAllByRole('link')).filter((a) => a.getAttribute('href') === '/goals/g1');
    expect(links.map((a) => a.textContent)).toEqual(expect.arrayContaining(['Make the UI finished', 'goal ›']));
  });
});

describe('a goal check-in turn', () => {
  it('shows the Goal check-in divider and no owner bubble', async () => {
    const conv: Conversation = { ...CHAT, id: 'gc1', title: 'Make the UI finished', goal_id: 'g1' };
    open(conv, [
      { id: 's', conversation_id: 'gc1', role: 'system', kind: 'internal', run_id: 'r1', text: 'Goal check-in: decide.', created_at: T },
      { id: 'a', conversation_id: 'gc1', role: 'assistant', text: 'Waiting on review.', run_id: 'r1', created_at: T },
    ]);
    expect(await screen.findByText('Goal check-in')).toBeTruthy();
    expect(screen.queryByText('Goal check-in: decide.')).toBeNull();
  });
});
