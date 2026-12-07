// @vitest-environment jsdom
// The Tasks list and the Task page keep the task on screen when a refetch fails, and say "Cannot reach
// onett" instead of the browser's "Failed to fetch"; a refusal shows the server's text; a 404 shows NotFound.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';

const api = vi.hoisted(() => ({ listTasks: vi.fn(), getTask: vi.fn(), listProjects: vi.fn() }));

vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

import { ApiError } from '../api';
import { TaskDetail } from './TaskDetail';
import { Tasks } from './Tasks';

const TASK = {
  id: 't1',
  title: 'Ship the thing',
  status: 'running',
  kind: 'feature',
  source: 'manual',
  role: 'senior-engineer',
  project: 'onett',
  attempts: 1,
  max_attempts: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as unknown as Task;

let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.listProjects.mockResolvedValue([]);
  api.listTasks.mockResolvedValue([TASK]);
  api.getTask.mockResolvedValue({ task: TASK, runs: [], approvals: [], children: [] });
});
afterEach(cleanup);

const show = (path: string, route: string, element: React.ReactElement) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const refetchFailing = async (error: unknown, mock: typeof api.listTasks) => {
  mock.mockRejectedValue(error);
  await act(async () => {
    await client.refetchQueries({ type: 'active' });
  });
};

const pages = [
  ['list', '/tasks', '/tasks', <Tasks key="l" />, () => api.listTasks, /Showing the list from/, /Tasks will appear when it answers/],
  ['detail', '/tasks/t1', '/tasks/:id', <TaskDetail key="d" />, () => api.getTask, /Showing this task as of/, /This task will load when it answers/],
] as const;

describe.each(pages)('%s page', (_n, path, route, element, mock, showing, firstLoad) => {
  it('keeps the data and says it is showing the last answer when onett does not answer', async () => {
    show(path, route, element);
    await screen.findByText('Ship the thing');
    await refetchFailing(new TypeError('Failed to fetch'), mock());
    await waitFor(() => expect(screen.getByText(showing)).toBeTruthy());
    expect(screen.getByText(/Cannot reach onett/)).toBeTruthy();
    expect(screen.getAllByText('Ship the thing').length).toBeGreaterThan(0);
    expect(screen.queryByText('Failed to fetch')).toBeNull();
  });

  it('says it will load when onett answers on a first load that fails', async () => {
    mock().mockRejectedValue(new TypeError('Failed to fetch'));
    show(path, route, element);
    await waitFor(() => expect(screen.getByText(firstLoad)).toBeTruthy());
    expect(screen.queryByText('Failed to fetch')).toBeNull();
  });

  it('keeps the data and shows the server text on a refusal', async () => {
    show(path, route, element);
    await screen.findByText('Ship the thing');
    await refetchFailing(new ApiError(403, 'owner only'), mock());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('owner only'));
    expect(screen.queryByText(/Cannot reach onett/)).toBeNull();
    expect(screen.getAllByText('Ship the thing').length).toBeGreaterThan(0);
  });

  it('clears the notice when the next fetch succeeds', async () => {
    show(path, route, element);
    await screen.findByText('Ship the thing');
    await refetchFailing(new TypeError('Failed to fetch'), mock());
    await waitFor(() => expect(screen.getByText(/Cannot reach onett/)).toBeTruthy());
    mock().mockResolvedValue(path === '/tasks' ? [TASK] : { task: TASK, runs: [], approvals: [], children: [] });
    await act(async () => {
      await client.refetchQueries({ type: 'active' });
    });
    await waitFor(() => expect(screen.queryByText(/Cannot reach onett/)).toBeNull());
  });
});

describe('task page', () => {
  it('shows NotFound on a 404 even with data cached', async () => {
    show('/tasks/t1', '/tasks/:id', <TaskDetail />);
    await screen.findByText('Ship the thing');
    await refetchFailing(new ApiError(404, 'task t1: not found'), api.getTask);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Task not found' })).toBeTruthy());
  });
});
