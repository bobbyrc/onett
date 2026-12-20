// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../types';
import { Users } from './Users';

// What each hook answers. The mutation mocks are rebuilt before each test.
const mocks = vi.hoisted(() => ({
  users: {} as Record<string, unknown>,
  create: {} as Record<string, unknown>,
  setRole: {} as Record<string, unknown>,
  setPassword: {} as Record<string, unknown>,
  remove: {} as Record<string, unknown>,
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useUsers: () => mocks.users,
  useCreateUser: () => mocks.create,
  useSetUserRole: () => mocks.setRole,
  useSetUserPassword: () => mocks.setPassword,
  useDeleteUser: () => mocks.remove,
}));

vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useMe: () => ({ username: 'ann', role: 'owner' }),
  loadAuthState: vi.fn(),
}));

const user = (username: string, role: User['role']): User => ({
  username,
  role,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

// The table row that shows a user's name.
const bobRow = () => screen.getByText('bob').closest('tr') as HTMLElement;

const mutation = () => ({ mutate: vi.fn(), isPending: false, variables: undefined, error: null, reset: vi.fn() });

// Ann is the only owner and is signed in; bob is an operator who can be removed.
const ann = user('ann', 'owner');
const bob = user('bob', 'operator');

beforeEach(() => {
  mocks.users = { data: [ann, bob], isSuccess: true, isPending: false, error: null, refetch: vi.fn() };
  mocks.create = mutation();
  mocks.setRole = mutation();
  mocks.setPassword = mutation();
  mocks.remove = mutation();
});

afterEach(() => {
  cleanup();
});

describe('Users page', () => {
  it('asks by name before removing, and removes only on the named button', () => {
    render(<Users />);
    fireEvent.click(within(bobRow()).getByRole('button', { name: 'Remove' }));

    expect(screen.getByRole('dialog', { name: 'Remove bob?' })).toBeTruthy();
    expect(mocks.remove.mutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove bob' }));
    expect((mocks.remove.mutate as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('bob');
  });

  it('closes the dialog without removing when the user keeps the account', () => {
    render(<Users />);
    fireEvent.click(within(bobRow()).getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep bob' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.remove.mutate).not.toHaveBeenCalled();
  });

  it('says why the only owner has no Remove and why your own row has no Set password', () => {
    render(<Users />);
    expect(screen.getByText('The only owner cannot be removed.')).toBeTruthy();
    expect(screen.getByText('Change your own password from the account menu.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
  });

  it('says how to fix a short password after the field is left, and keeps what was typed', () => {
    render(<Users />);
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const password = screen.getByLabelText('Password') as HTMLInputElement;
    fireEvent.change(password, { target: { value: 'short' } });
    fireEvent.blur(password);

    expect(screen.getByText('Use at least 12 characters. This one has 5.')).toBeTruthy();
    expect(password.value).toBe('short');
  });
});
