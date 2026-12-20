// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveIndicator } from './LiveIndicator';
import { PauseSwitch } from './PauseSwitch';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('The line state and the pause switch when onett does not answer', () => {
  it('shows a grey ring and "Offline", not "Line running" and not a raw fetch error', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <LiveIndicator />
        <PauseSwitch />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/^Offline/)).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.queryByText('Line running')).toBeNull();
    expect(container.querySelector('.line-state')?.getAttribute('data-state')).toBe('off');
  });
});
