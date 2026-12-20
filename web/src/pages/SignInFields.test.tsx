// @vitest-environment jsdom
// Field checks on the sign-in sheet: a password that is too short or a confirmation that does not
// match is named only after the reader has left that field, and only while creating the account.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ setUp: vi.fn(), signIn: vi.fn(), checkAuthState: vi.fn() }));
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), ...auth }));

import { SignIn } from './SignIn';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('SignIn field checks', () => {
  it('names a short password once the field is left, and clears the note when it is fixed', () => {
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    const password = screen.getByLabelText(/^Password/);

    fireEvent.change(password, { target: { value: 'short' } });
    fireEvent.blur(password);
    expect(screen.getByText('Use at least 12 characters. This one has 5.')).toBeTruthy();
    expect(password.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(password, { target: { value: 'a-long-password-123' } });
    expect(screen.queryByText(/Use at least/)).toBeNull();
    expect(password).toHaveProperty('value', 'a-long-password-123');
  });

  it('names a confirmation that does not match once the field is left, and clears it when they match', () => {
    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'a-long-password-123' } });
    const confirm = screen.getByLabelText('Confirm password');

    fireEvent.change(confirm, { target: { value: 'a-different-password' } });
    fireEvent.blur(confirm);
    expect(screen.getByText('The passwords do not match.')).toBeTruthy();
    expect(confirm.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(confirm, { target: { value: 'a-long-password-123' } });
    expect(screen.queryByText('The passwords do not match.')).toBeNull();
  });

  it('shows no password note in sign-in mode, and the setup steps only while creating', () => {
    render(<SignIn setup={false} expired={false} />);
    const password = screen.getByLabelText('Password');
    fireEvent.change(password, { target: { value: 'abc' } });
    fireEvent.blur(password);
    expect(screen.queryByText(/Use at least/)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Setting up onett' })).toBeNull();
    cleanup();

    window.location.hash = '#setup=0a1b2c';
    render(<SignIn setup={true} expired={false} />);
    const steps = screen.getByRole('list', { name: 'Setting up onett' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
  });
});
