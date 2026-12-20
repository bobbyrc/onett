// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Approval, Task, TaskDetail } from '../types';
import { ApprovalCard } from './ApprovalCard';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

beforeEach(() => vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch'))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const approval: Approval = {
  id: 'a1',
  task_id: 't9',
  project: 'onett',
  kind: 'merge',
  title: 'Merge the thing',
  reason: 'Needs a look',
  status: 'pending',
  created_at: '2026-01-01T10:00:00Z',
};

function show(task: Task | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  if (task) client.setQueryData(keys.task('t9'), { task, runs: [], approvals: [], children: [] } as TaskDetail);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ApprovalCard approval={approval} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ApprovalCard: why onett asks', () => {
  it('shows the risk, the pull request and each reason the task was rated', () => {
    show({ id: 't9', title: 'x', risk: 'medium', pr_number: 297, risk_reasons: ['Touches auth', 'Large diff'] } as Task);
    expect(document.body.textContent).toContain('PR #297');
    // Each reason carries the risk level as a pill with its words.
    expect(Array.from(document.querySelectorAll('.dec-rules li')).map((li) => li.textContent)).toEqual(['Medium riskTouches auth', 'Medium riskLarge diff']);
    // A merge approval's reason repeats the risk and reasons above, so it is hidden once they show.
    expect(screen.queryByText('Needs a look')).toBeNull();
  });

  it('falls back to the approval reason alone when the task is not loaded', () => {
    show(undefined);
    expect(screen.getByText('Needs a look')).toBeTruthy();
    expect(document.querySelector('.risk')).toBeNull();
    expect(document.body.textContent).not.toContain('PR #');
  });
});
