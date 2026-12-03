// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PauseSwitch } from './PauseSwitch';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PauseSwitch when onett does not answer', () => {
  it('goes grey and says it cannot reach onett, not a raw fetch error', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <PauseSwitch />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Cannot reach onett')).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    const lamp = container.querySelector('.lamp');
    expect(lamp?.classList.contains('lamp-off')).toBe(true);
    expect(lamp?.classList.contains('lamp-run')).toBe(false);
  });
});
