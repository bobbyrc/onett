// @vitest-environment jsdom
// The first-account sheet needs the setup code that `onett open` puts in the address. Without it
// the sheet only says how to get one; with it, the code goes to the server with the new account.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';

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

  it('removes a replacement fragment when the same code is pasted again', async () => {
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    await waitFor(() => expect(window.location.hash).toBe(''));

    window.location.hash = '#setup=0a1b2c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));

    expect(screen.getByText('Setup link received. Select Create account to continue.')).toBeTruthy();
    await waitFor(() => expect(window.location.hash).toBe(''));
  });

  it('clears a rejected-link error on replacement and preserves drafts', async () => {
    auth.setUp.mockRejectedValueOnce(new ApiError(403, 'rejected'));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('This setup link didn’t work'));

    window.location.hash = '#setup=1a2b3c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Setup link received. Select Create account to continue.')).toBeTruthy();
    expect(screen.getByLabelText(/^Username/)).toHaveProperty('value', 'owner');
    expect(screen.getByLabelText(/^Password/)).toHaveProperty('value', 'a-long-password-123');
    await waitFor(() => expect(window.location.hash).toBe(''));
    auth.setUp.mockRejectedValueOnce(new ApiError(403, 'rejected'));
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(auth.setUp).toHaveBeenLastCalledWith('owner', 'a-long-password-123', '1a2b3c'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('This setup link didn’t work'));
    expect(screen.queryByText('Setup link received. Select Create account to continue.')).toBeNull();
  });

  it('switches to sign-in when another owner account already exists', async () => {
    auth.setUp.mockRejectedValueOnce(new ApiError(409, 'already configured'));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy());
    expect(screen.getByText('An owner account already exists. Sign in.')).toBeTruthy();
    expect(screen.queryByLabelText('Confirm password')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('switches to sign-in when a pending setup request confirms an owner exists', async () => {
    let rejectSetup!: (error: Error) => void;
    auth.setUp.mockImplementationOnce(() => new Promise((_, reject) => { rejectSetup = reject; }));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    window.location.hash = '#setup=1a2b3c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    expect(screen.getByText('Setup link received. Select Create account to continue.')).toBeTruthy();

    await act(async () => rejectSetup(new ApiError(409, 'already configured')));

    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByText('An owner account already exists. Sign in.')).toBeTruthy();
    expect(screen.queryByText('Setup link received. Select Create account to continue.')).toBeNull();
    expect(screen.queryByLabelText('Confirm password')).toBeNull();
  });

  it('keeps the replacement setup link locked until the pending request settles', async () => {
    let rejectFirst!: (error: Error) => void;
    auth.setUp.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    window.location.hash = '#setup=1a2b3c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    await act(async () => rejectFirst(new ApiError(409, 'already configured')));

    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByText('An owner account already exists. Sign in.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(auth.setUp).toHaveBeenCalledTimes(1);
  });

  it('does not submit a pasted setup link while an earlier request is pending', async () => {
    let rejectFirst!: (error: Error) => void;
    auth.setUp.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    window.location.hash = '#setup=1a2b3c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    await act(async () => rejectFirst(new ApiError(409, 'already configured')));
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByText('An owner account already exists. Sign in.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(auth.setUp).toHaveBeenCalledTimes(1);
  });

  it('ignores a late rejection when a superseded code is received again', async () => {
    let rejectSetup!: (error: Error) => void;
    auth.setUp.mockImplementationOnce(() => new Promise((_, reject) => { rejectSetup = reject; }));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    window.location.hash = '#setup=1a2b3c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    await waitFor(() => expect(screen.getByText('Setup link received. Select Create account to continue.')).toBeTruthy());
    window.location.hash = '#setup=0a1b2c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    await waitFor(() => expect(window.location.hash).toBe(''));

    await act(async () => rejectSetup(new ApiError(403, 'rejected')));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('consumes setup links during sign-in without changing sign-in feedback', async () => {
    auth.signIn.mockRejectedValueOnce(new ApiError(401, 'unauthorized'));
    window.location.hash = '';
    render(<SignIn setup={false} expired={true} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Wrong username or password.'));

    window.location.hash = '#setup=0a1b2c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));

    expect(screen.getByRole('alert').textContent).toContain('Wrong username or password.');
    expect(screen.getByText('Your session ended. Sign in again.')).toBeTruthy();
    expect(screen.queryByText('Setup link received. Select Create account to continue.')).toBeNull();
    await waitFor(() => expect(window.location.hash).toBe(''));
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

  it('shows and clears the waiting message for a slow account setup request', async () => {
    window.location.hash = '#setup=0a1b2c';
    vi.useFakeTimers();
    let rejectSetup!: (error: Error) => void;
    auth.setUp.mockImplementationOnce(() => new Promise((_, reject) => { rejectSetup = reject; }));
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting for onett. Check your connection.');

    await act(async () => rejectSetup(new TypeError('connection lost')));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t confirm that the account was created.');
  });

  it('keeps a pending setup submission locked when a replacement link arrives', async () => {
    let rejectSetup!: (error: Error) => void;
    auth.setUp.mockImplementationOnce(() => new Promise((_, reject) => { rejectSetup = reject; }));
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Username/), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'a-long-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    window.location.hash = '#setup=1a2b3c';
    act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    expect(screen.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Creating account…' }));
    expect(auth.setUp).toHaveBeenCalledTimes(1);

    await act(async () => rejectSetup(new ApiError(502, 'Bad Gateway')));
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t confirm that the account was created.');
    expect(screen.queryByText('Setup link received. Select Create account to continue.')).toBeNull();
  });

  it('does not show the slow submission message while checking auth after create', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });

  it('removes the waiting message when a stalled sign-in completes with an error', async () => {
    window.location.hash = '';
    vi.useFakeTimers();
    let rejectSignIn!: (error: Error) => void;
    auth.signIn.mockImplementationOnce(() => new Promise((_, reject) => { rejectSignIn = reject; }));
    render(<SignIn setup={false} expired={false} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'owner' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting for onett. Check your connection.');

    await act(async () => rejectSignIn(new ApiError(401, 'unauthorized')));

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong username or password.');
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
