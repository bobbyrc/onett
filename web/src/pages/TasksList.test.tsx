// @vitest-environment jsdom
// The Tasks list: each row's place in the nine stages, the jump row over the groups, the columns,
// the filtered and unfiltered empty states, and the loading state.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';

const api = vi.hoisted(() => ({ listTasks: vi.fn(), getTask: vi.fn(), listProjects: vi.fn() }));

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

import { agentLabel } from '../lib/agentLabel';
import { Tasks } from './Tasks';

const base = {
  project: 'onett',
  kind: 'feature',
  source: 'manual',
  role: 'senior-engineer',
  risk: 'low',
  attempts: 1,
  max_attempts: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};
const task = (id: string, title: string, status: string, extra: Partial<Task> = {}) =>
  ({ ...base, id, title, status, ...extra }) as unknown as Task;

const BLOCKED = task('b1', 'Blocked thing', 'blocked', { blocked_cause: 'CI failed twice' });
const APPROVAL = task('a1', 'Approval thing', 'awaiting_approval');
const RUNNING = task('r1', 'Running thing', 'running');
const QUEUED = task('q1', 'Queued thing', 'queued');
const RETRIED = task('t1', 'Retried thing', 'running', { attempts: 2, max_attempts: 3 });

let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.listProjects.mockResolvedValue([]);
  api.listTasks.mockResolvedValue([BLOCKED, APPROVAL, RUNNING, QUEUED]);
});
afterEach(cleanup);

const show = (url: string) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Tasks />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const rowOf = (title: string) => screen.getByText(title).closest('tr') as HTMLElement;

describe('Tasks list', () => {
  it('shows each row where it is in the nine stages', async () => {
    show('/tasks');
    await screen.findByText('Running thing');
    const stage = within(rowOf('Running thing')).getByRole('img');
    expect(stage.getAttribute('aria-label')).toBe('Stage 2 of 9: Agent run, moving');
    for (const title of ['Blocked thing', 'Approval thing', 'Queued thing']) {
      expect(within(rowOf(title)).getByRole('img').getAttribute('aria-label')).toMatch(/^Stage \d of 9: /);
    }
  });

  it('has a jump row with one button per group and its count', async () => {
    show('/tasks');
    await screen.findByText('Running thing');
    const nav = screen.getByRole('navigation', { name: 'Jump to a group' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons).toHaveLength(3);
    expect(buttons.map((b) => b.querySelector('strong')?.textContent)).toEqual(['2', '1', '1']);
    expect(buttons[0].textContent).toBe('2need you');
  });

  it('has no Role or Attempts column, and puts the role in the title cell', async () => {
    show('/tasks');
    await screen.findByText('Running thing');
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toContain('Task');
    expect(headers).toContain('Stage');
    expect(headers).not.toContain('Role');
    expect(headers).not.toContain('Attempts');
    const role = agentLabel(RUNNING.role);
    expect(role).not.toBe('');
    expect(rowOf('Running thing').textContent).toContain(role);
  });

  it('shows the attempt count beside the stage when a task was retried', async () => {
    api.listTasks.mockResolvedValue([RETRIED]);
    show('/tasks');
    await screen.findByText('Retried thing');
    expect(screen.getByText(/attempt 2 of 3/)).toBeTruthy();
  });

  it('with a filter and no rows says nothing matches, and Clear filters removes the parameter', async () => {
    api.listTasks.mockResolvedValue([]);
    show('/tasks?project=x');
    await screen.findByText(/No tasks match these filters\./);
    const [clearInFilters] = screen.getAllByRole('button', { name: 'Clear filters' });
    await act(async () => {
      clearInFilters.click();
    });
    await screen.findByText(/^No task is in flight\./);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('with no parameters and no rows explains that no task is in flight', async () => {
    api.listTasks.mockResolvedValue([]);
    show('/tasks');
    await screen.findByText(/^No task is in flight\./);
    expect(screen.queryByText(/No tasks match these filters/)).toBeNull();
  });

  it('shows a loading state with a status role while the first load is pending', () => {
    api.listTasks.mockReturnValue(new Promise(() => {}));
    show('/tasks');
    const label = screen.getByText('Loading tasks…');
    expect(label.closest('[role="status"]')).not.toBeNull();
  });
});
