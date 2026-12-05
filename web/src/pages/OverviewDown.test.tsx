// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import { shortTime } from '../lib/activity';
import { Overview } from './Overview';

vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => true }));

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
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.queryByText('Activity')).toBeNull();
  });

  it('keeps the old data and says how old it is when a refetch fails', async () => {
    down();
    // Always in the past (a fixed clock time is in the future when CI runs early in the day, and
    // react-query then treats the data as fresh and never refetches).
    const at = Date.now() - 5 * 60_000;
    const since = shortTime(new Date(at), Date.now());
    show((client) => {
      client.setQueryData(keys.projectsAll, [], { updatedAt: at });
      client.setQueryData(keys.problemsAll, [], { updatedAt: at });
      client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    });
    await waitFor(() => expect(screen.getByText(new RegExp(`Not updated since ${since}\\.`))).toBeTruthy());
    expect(screen.getByText(/this is what it last said/)).toBeTruthy();
    expect(screen.queryByText('Cannot reach onett')).toBeNull();
  });

  it('does not claim setup is empty when a cached empty project list fails to refresh', async () => {
    down();
    const at = Date.now() - 5 * 60_000;
    show((client) => {
      client.setQueryData(keys.projectsAll, [], { updatedAt: at });
      client.setQueryData(keys.problemsAll, [], { updatedAt: at });
      client.setQueryData(keys.approvalList('pending'), [], { updatedAt: at });
    });

    expect(screen.getByText('Finish setting up onett')).toBeTruthy();
    expect(screen.getByText('Project activity appears here after you add a project.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Not updated since/)).toBeTruthy());
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.queryByText('Finish setting up onett')).toBeNull();
    expect(screen.queryByText('Project activity appears here after you add a project.')).toBeNull();
    expect(screen.getAllByText(/Failed to fetch/).length).toBeGreaterThan(0);
  });
});
