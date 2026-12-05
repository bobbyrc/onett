// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { loadAuthState, useAuthState } from './auth';

function SessionBoundary() {
  const auth = useAuthState();
  return <p>{auth.status === 'signed-out' && auth.expired ? 'Sign in again' : 'Signed in'}</p>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('moves the signed-in session to sign-in after a real deployments 401 response', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path === '/api/v1/auth/state') {
      return new Response(JSON.stringify({
        setup_required: false,
        user: { username: 'owner', role: 'owner', created_at: '', updated_at: '' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'session expired' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }));

  await loadAuthState();
  render(<SessionBoundary />);
  expect(screen.getByText('Signed in')).toBeInTheDocument();
  await expect(api.listDeployments()).rejects.toMatchObject({ status: 401 });
  await waitFor(() => expect(screen.getByText('Sign in again')).toBeInTheDocument());
});
