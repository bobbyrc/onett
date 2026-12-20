// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Need } from '../lib/needs';
import type { Problem } from '../types';
import { DecisionPane } from './DecisionPane';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

beforeEach(() => vi.stubGlobal('fetch', () => new Promise(() => {})));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const problem: Problem = {
  kind: 'blocked_tasks',
  project: 'onett',
  key: 'p1',
  title: 'checks failed',
  detail: 'exit status 2',
  count: 1,
  since: '2026-01-01T10:00:00Z',
  tasks: [{ id: 't1', title: 'Fix it', attempts: 2, max_attempts: 3 }],
};
const need: Need = { kind: 'problem', key: 'p1', project: 'onett', lamp: 'stop', since: problem.since, problem };

function show(props: Partial<React.ComponentProps<typeof DecisionPane>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DecisionPane need={undefined} position={null} decided={null} onDecided={() => {}} now={0} loading={false} first={null} backTo="?track=1" {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DecisionPane', () => {
  it('shows the stamp word once a decision was made', () => {
    show({ need, position: { index: 0, total: 1 }, decided: { word: 'Approved', tone: 'ok' } });
    expect(screen.getByRole('status').textContent).toBe('Approved');
  });

  it('says which decision of how many is open', () => {
    show({ need, position: { index: 1, total: 5 } });
    expect(screen.getByText('Decision 2 of 5')).toBeTruthy();
    expect(screen.getByRole('link', { name: '← Inbox' }).getAttribute('href')).toBe('/?track=1');
  });

  it('shows the calm card when nothing needs the owner', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Nothing needs you.' })).toBeTruthy();
  });

  it('shows the first-run content in place of the calm card', () => {
    show({ first: <p>Add a project</p> });
    expect(screen.getByText('Add a project')).toBeTruthy();
    expect(screen.queryByText('Nothing needs you.')).toBeNull();
  });

  it('shows a skeleton while the lists load', () => {
    show({ loading: true });
    expect(screen.getByText('Loading what needs you')).toBeTruthy();
    expect(screen.queryByText('Nothing needs you.')).toBeNull();
  });
});
