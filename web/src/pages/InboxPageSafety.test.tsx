// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Approval, ProjectView } from '../types';
import { Overview } from './Overview';

const stream = vi.hoisted(() => ({ status: 'live' }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));
vi.mock('../events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../events')>()),
  useLiveStatus: () => stream.status,
  subscribe: () => () => {},
}));

const posts = vi.fn();
beforeEach(() => {
  stream.status = 'live';
  posts.mockReset();
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts(url);
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return new Promise(() => {});
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const project: ProjectView = {
  name: 'alpha', repo: 'owner/alpha', path: '/tmp/alpha', default_branch: 'main', policy: 'default',
  deploy: null, observe: [], paused: false, paused_by: '',
  counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
};
const approval: Approval = {
  id: 'ap1', task_id: 't2', project: 'alpha', kind: 'merge', title: 'Merge the retry fix', reason: 'Touches the scheduler',
  status: 'pending', head_sha: 'abcdef1234567890', created_at: '2026-01-01T11:00:00Z',
};

function show(approvals: Approval[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.projectsAll, [project]);
  client.setQueryData(keys.problemsAll, []);
  client.setQueryData(keys.approvalList('pending'), approvals);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Inbox page while a decision is stamped', () => {
  it('sends one decision, not a second on another keypress', async () => {
    show([approval]);
    fireEvent.keyDown(document.body, { key: 'a' });
    await waitFor(() => expect(screen.getByText('Approved')).toBeTruthy());
    expect(posts).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'a' });
    fireEvent.keyDown(document.body, { key: 'x' });
    expect(posts).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-pane] [inert]')).not.toBeNull();
  });
});

describe('Inbox page headline and the connection', () => {
  it('stops saying all clear once a stream that never connected has been down for 5 seconds', () => {
    vi.useFakeTimers();
    stream.status = 'reconnecting';
    show([]);
    expect(screen.getByText('All clear')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText('All clear')).toBeNull();
    expect(screen.getByText('Nothing needed you at last contact')).toBeTruthy();
    expect(screen.getByText('Onett is not answering right now, so this may be out of date.')).toBeTruthy();
  });
});
