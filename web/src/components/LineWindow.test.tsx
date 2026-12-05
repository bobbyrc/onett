// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const role = { operate: true };
const mutate = vi.fn();
let paused = true;

vi.mock('../auth', () => ({ useCan: () => role.operate }));
vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useControl: () => ({
    data: { paused, pause: paused ? { reason: 'owner', by: 'bcraig', since: new Date(2026, 0, 1, 9, 14).toISOString() } : null },
  }),
  useProjects: () => ({ data: [{ name: 'app' }], isSuccess: true }),
  useStats: () => ({ data: undefined }),
  useTogglePause: () => ({ mutate, isPending: false, error: null }),
}));

import { LineWindow } from './AndonBoard';

afterEach(() => {
  cleanup();
  mutate.mockReset();
  role.operate = true;
  paused = true;
});

describe('LineWindow when paused', () => {
  it('says who paused it and offers Resume to an operator', () => {
    render(<LineWindow />);
    expect(screen.getByText('Line paused')).toBeTruthy();
    expect(screen.getByText('Paused by bcraig since 09:14.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(mutate).toHaveBeenCalledWith(false);
  });

  it('shows a viewer the pause but no button', () => {
    role.operate = false;
    render(<LineWindow />);
    expect(screen.getByText('Paused by bcraig since 09:14.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows no pause line or button while running', () => {
    paused = false;
    render(<LineWindow />);
    expect(screen.getByText('Line running')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
