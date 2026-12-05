// @vitest-environment jsdom
// The first-account sheet needs the setup code that `onett open` puts in the address. Without it
// the sheet only says how to get one; with it, the code goes to the server with the new account.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ setUp: vi.fn(), signIn: vi.fn(), checkAuthState: vi.fn() }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), ...auth }));

import { SignIn } from './SignIn';

beforeEach(() => {
  vi.clearAllMocks();
  auth.setUp.mockResolvedValue(undefined);
  auth.signIn.mockResolvedValue(undefined);
  auth.checkAuthState.mockResolvedValue({ status: 'setup' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.location.hash = '';
});

describe('SignIn setup code', () => {
  it('shows the instruction, and no form fields, when setup has no code', () => {
    window.location.hash = '';
    render(<SignIn setup={true} expired={false} />);

    expect(screen.getByRole('heading', { name: 'Create the owner account' })).toBeTruthy();
    expect(screen.getByText(/onett open/)).toBeTruthy();
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
  });

  it('sends the code from the address with the new account', async () => {
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);

    // The setup labels carry their hint text, so match them by prefix.
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(auth.setUp).toHaveBeenCalledWith('owner', 'a-long-password-123', '0a1b2c'));
  });

  it('removes the code from the address bar after reading it', async () => {
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);

    await waitFor(() => expect(window.location.hash).toBe(''));
  });

  it('reads a setup link pasted into the open page', async () => {
    window.location.hash = '';
    render(<SignIn setup={true} expired={false} />);
    expect(screen.getByText(/onett open/)).toBeTruthy();

    window.location.hash = '#setup=0a1b2c';
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' })).toBeTruthy());
    expect(screen.queryByText(/onett open/)).toBeNull();
  });

  it('keeps sign-in mode unchanged without a code', () => {
    window.location.hash = '';
    render(<SignIn setup={false} expired={false} />);

    expect(screen.getByLabelText('Username')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByText(/onett open/)).toBeNull();
  });

  it('sends one sign-in request and explains a lost response', async () => {
    window.location.hash = '';
    auth.signIn.mockRejectedValue(new TypeError('connection lost'));
    render(<SignIn setup={false} expired={false} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(auth.signIn).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t finish signing in. Check your connection and try again.');
  });

  it('shows the pending label and waiting message after five seconds', async () => {
    window.location.hash = '';
    vi.useFakeTimers();
    auth.signIn.mockReturnValue(new Promise(() => {}));
    render(<SignIn setup={false} expired={false} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting for onett. Check your connection.');
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });

  it('explains an interrupted sign-in after a gateway error', async () => {
    window.location.hash = '';
    auth.signIn.mockRejectedValue(new (await import('../api')).ApiError(502, 'Bad Gateway'));
    render(<SignIn setup={false} expired={false} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t finish signing in. Check your connection and try again.');
  });

  it('keeps account creation unavailable after an uncertain response until auth is checked', async () => {
    window.location.hash = '#setup=0a1b2c';
    auth.setUp.mockRejectedValue(new TypeError('connection lost'));
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm that the account was created.');
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeEnabled();
    expect(auth.setUp).toHaveBeenCalledTimes(1);
  });

  it('treats a server error after create as uncertain and clears the alert after checking', async () => {
    window.location.hash = '#setup=0a1b2c';
    auth.setUp.mockRejectedValue(new (await import('../api')).ApiError(502, 'Bad Gateway'));
    auth.checkAuthState.mockResolvedValue({ status: 'setup' });
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('button', { name: 'Check connection' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
    expect(auth.setUp).toHaveBeenCalledTimes(1);
  });

  it('lets a stalled auth check be retried without unlocking create', async () => {
    window.location.hash = '#setup=0a1b2c';
    vi.useFakeTimers();
    auth.setUp.mockRejectedValue(new TypeError('connection lost'));
    auth.checkAuthState.mockReturnValue(new Promise(() => {}));
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await act(async () => Promise.resolve());
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));

    expect(screen.getByRole('button', { name: 'Check connection' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    expect(auth.setUp).toHaveBeenCalledTimes(1);
  });

  it('switches to sign-in when auth check finds an existing account without a session', async () => {
    window.location.hash = '#setup=0a1b2c';
    auth.setUp.mockRejectedValue(new TypeError('connection lost'));
    auth.checkAuthState.mockResolvedValue({ status: 'signed-out', expired: false });
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('button', { name: 'Check connection' });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(auth.setUp).toHaveBeenCalledTimes(1);
    expect(auth.checkAuthState).toHaveBeenCalledTimes(1);
  });
});
