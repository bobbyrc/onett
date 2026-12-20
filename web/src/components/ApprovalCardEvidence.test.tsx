// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Approval, Task, TaskChange, TaskDetail } from '../types';
import { ApprovalCard } from './ApprovalCard';

const role = vi.hoisted(() => ({ operate: true }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => role.operate }));

beforeEach(() => {
  role.operate = true;
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const approval = (over: Partial<Approval> = {}): Approval => ({
  id: 'ap1',
  task_id: 't1',
  project: 'onett',
  kind: 'merge',
  title: 'Merge the retry fix',
  reason: 'Touches the scheduler',
  status: 'pending',
  head_sha: 'abcdef1234567890',
  created_at: '2026-01-01T10:00:00Z',
  ...over,
});

const task = { id: 't1', title: 'Fix', project: 'onett', risk: 'high', risk_reasons: ['Edits the scheduler'], pr_number: 12, summary: 'Fixes retries.' } as unknown as Task;
const detail = { task, runs: [], approvals: [], children: [] } as TaskDetail;
const change: TaskChange = {
  files: [
    { path: 'a.go', additions: 12, deletions: 3 },
    { path: 'b.go', additions: 2, deletions: 0 },
  ],
  files_truncated: false,
  checks: [
    { name: 'build', status: 'passed', duration_ms: 12000 },
    { name: 'vet', status: 'passed' },
    { name: 'test', status: 'running' },
  ],
};

function show(card: Approval, seed?: { change?: TaskChange; noDetail?: boolean }, props: Partial<Parameters<typeof ApprovalCard>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  if (!seed?.noDetail) client.setQueryData(keys.task('t1'), detail);
  if (seed?.change) client.setQueryData(keys.taskChange('t1'), seed.change);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ApprovalCard approval={card} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ApprovalCard evidence', () => {
  it('shows the files, counts, checks and the pin of a pending merge', () => {
    const { container } = show(approval(), { change });
    expect(screen.getByText('a.go')).toBeTruthy();
    expect(screen.getByText('+12')).toBeTruthy();
    expect(screen.getByText('−3')).toBeTruthy();
    expect(screen.getByText(/· 2 files, \+14 −3/)).toBeTruthy();
    expect(screen.getByText(/· 2 of 3 passed/)).toBeTruthy();
    expect(screen.getByText(/Your approval covers commit/).textContent).toBe('Your approval covers commit abcdef1 on PR #12. A new push withdraws it.');
    expect(container.querySelector('.ev-checks [data-shape="tick"]')).not.toBeNull();
  });

  it('says no checks were reported without any tick', () => {
    const { container } = show(approval(), { change: { ...change, checks: [] } });
    expect(screen.getByText('No checks reported')).toBeTruthy();
    expect(container.querySelector('.ev-checks [data-shape="tick"]')).toBeNull();
  });

  it('says not available when the change has neither list', () => {
    show(approval(), { change: { files_truncated: false } });
    expect(screen.getByText('Files: not available')).toBeTruthy();
    expect(screen.getByText('Checks: not available')).toBeTruthy();
  });

  it('says not available when the change request fails', async () => {
    show(approval());
    expect(await screen.findByText('Files: not available')).toBeTruthy();
    expect(screen.getByText('Checks: not available')).toBeTruthy();
  });

  it('says the list was cut when it is truncated', () => {
    show(approval(), { change: { ...change, files_truncated: true } });
    expect(screen.getByText('The list was cut at 2 files. There are more.')).toBeTruthy();
  });

  it('counts a running check as not passed', () => {
    show(approval(), { change });
    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getByText(/2 of 3 passed/)).toBeTruthy();
  });

  it('shows a viewer no buttons and says it waits on an operator', () => {
    role.operate = false;
    show(approval(), { change });
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.getByText(/Waiting on an operator/)).toBeTruthy();
  });

  it('shows a decided approval with its status and no buttons', () => {
    show(approval({ status: 'approved', decided_at: '2026-01-01T11:00:00Z' }));
    expect(screen.getByText('Merge approval')).toBeTruthy();
    expect(screen.getByText('What it covered')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Approve|Reject/ })).toBeNull();
    expect(screen.getByText(/Covered commit/)).toBeTruthy();
  });

  it('marks the buttons with hotkeys only when asked', () => {
    const { unmount } = show(approval(), { change }, { hotkeys: true });
    expect(document.querySelector('[data-key="a"]')?.getAttribute('aria-keyshortcuts')).toBe('A');
    expect(document.querySelector('[data-key="x"]')).not.toBeNull();
    unmount();
    show(approval(), { change });
    expect(document.querySelector('[data-key]')).toBeNull();
  });

  it('labels a non-merge approval Approve', () => {
    show(approval({ kind: 'command' }));
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByText('Approve a command')).toBeTruthy();
  });

  it('says not available for the review when the task did not load', async () => {
    show(approval(), { noDetail: true });
    const review = (await screen.findByText('Review')).closest('section') as HTMLElement;
    expect(await within(review).findByText('not available')).toBeTruthy();
  });

  it('shows no files or checks when the pull request moved past the approved commit', () => {
    show(approval(), { change: { ...change, head_sha: 'fffffff1234567890' } });
    expect(screen.getByText('The pull request has a newer commit than this approval covers, so its files and checks are not shown here.')).toBeTruthy();
    expect(screen.getByText('Files: not available')).toBeTruthy();
    expect(screen.getByText('Checks: not available')).toBeTruthy();
    expect(screen.queryByText('a.go')).toBeNull();
  });

  it('shows the evidence when the pull request is still at the approved commit', () => {
    show(approval(), { change: { ...change, head_sha: 'abcdef1234567890' } });
    expect(screen.getByText('a.go')).toBeTruthy();
    expect(screen.queryByText(/newer commit/)).toBeNull();
  });
});
