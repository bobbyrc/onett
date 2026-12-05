import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthStateResponse, User } from './types';

const api = vi.hoisted(() => ({ getAuthState: vi.fn() }));
vi.mock('./api', () => api);

const alice: User = {
  username: 'alice',
  role: 'owner',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  api.getAuthState.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('auth connection recovery', () => {
  it('shows the recovery state after five seconds and ignores an older read', async () => {
    const first = deferred<AuthStateResponse>();
    const latest = deferred<AuthStateResponse>();
    api.getAuthState.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
    const auth = await import('./auth');

    const oldRead = auth.loadAuthState();
    const oldSignal = api.getAuthState.mock.calls[0][0] as AbortSignal;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(auth.getAuthState()).toEqual({ status: 'loading', delayed: true });

    const newRead = auth.loadAuthState();
    expect(oldSignal.aborted).toBe(true);
    latest.resolve({ setup_required: false, user: alice });
    await newRead;
    first.resolve({ setup_required: true, user: null });
    await oldRead;

    expect(auth.getAuthState()).toEqual({ status: 'signed-in', user: alice });
  });

  it('shows recovery immediately after a transport failure and keeps it through auto-retry', async () => {
    api.getAuthState.mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValueOnce({
      setup_required: true,
      user: null,
    });
    const auth = await import('./auth');

    await auth.loadAuthState();
    expect(auth.getAuthState()).toEqual({ status: 'loading', delayed: true });
    await vi.advanceTimersByTimeAsync(2_000);

    expect(api.getAuthState).toHaveBeenCalledTimes(2);
    expect(auth.getAuthState()).toEqual({ status: 'setup' });
  });

  it('gives an auth state check a deadline and allows a newer check to succeed', async () => {
    api.getAuthState.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce({
      setup_required: true,
      user: null,
    });
    const auth = await import('./auth');

    const stalled = auth.checkAuthState();
    const stalledSignal = api.getAuthState.mock.calls[0][0] as AbortSignal;
    const timedOut = expect(stalled).rejects.toThrow('Auth check timed out');
    await vi.advanceTimersByTimeAsync(5_000);
    await timedOut;
    expect(stalledSignal.aborted).toBe(true);
    await expect(auth.checkAuthState()).resolves.toEqual({ status: 'setup' });
    expect(auth.getAuthState()).toEqual({ status: 'setup' });
  });
});
