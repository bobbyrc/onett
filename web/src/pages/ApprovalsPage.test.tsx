// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { Approval } from '../types';
import { Approvals } from './Approvals';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const approval = (id: string, status: Approval['status']): Approval => ({
  id,
  task_id: `t-${id}`,
  project: 'onett',
  kind: 'command',
  title: `Title ${id}`,
  reason: '',
  status,
  created_at: '2026-01-01T10:00:00Z',
});

function show(url: string, seed?: (client: QueryClient) => void) {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed?.(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Approvals />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Approvals page', () => {
  it('says nothing waits when nothing is pending', () => {
    show('/approvals', (c) => c.setQueryData(keys.approvalList('pending'), []));
    expect(screen.getByText('Nothing waits on you. Approvals appear here when a change needs your sign-off.')).toBeTruthy();
  });

  it('groups waiting and decided approvals in the all scope', () => {
    show('/approvals?scope=all', (c) => c.setQueryData(keys.approvalList('all'), [approval('a', 'pending'), approval('b', 'approved')]));
    expect(screen.getByRole('heading', { name: /Waiting/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Decided/ })).toBeTruthy();
  });

  it('shows a loading skeleton before the list arrives', () => {
    const { container } = show('/approvals');
    expect(screen.getByText('Loading approvals')).toBeTruthy();
    expect(container.querySelectorAll('.approvals-skeleton').length).toBe(2);
  });
});
