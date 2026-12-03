// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import { Overview } from './Overview';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// onett does not answer: every request fails like a dropped network.
const down = () => vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));

const show = (seed: (client: QueryClient) => void) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('Overview when onett does not answer', () => {
  it('shows only the verdict when nothing was ever loaded', async () => {
    down();
    show(() => {});
    expect(await screen.findByText('Cannot reach onett')).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.queryByText('Activity')).toBeNull();
  });

  it('keeps the old data and says how old it is when a refetch fails', async () => {
    down();
    const at = new Date().setHours(14, 2, 0, 0);
    show((client) => {
      client.setQueryData(keys.projectsAll, [], { updatedAt: at });
      client.setQueryData(keys.problemsAll, [], { updatedAt: at });
      client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    });
    await waitFor(() => expect(screen.getByText(/Not updated since 14:02\./)).toBeTruthy());
    expect(screen.getByText(/this is what it last said/)).toBeTruthy();
    expect(screen.queryByText('Cannot reach onett')).toBeNull();
  });
});
