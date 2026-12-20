// @vitest-environment jsdom
// The delete dialog of the Secrets panel, and the value form that must stay a password field,
// rendered for real. A value is never shown, so the form is checked by its input type.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecretsPanel } from './SecretsPanel';

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  secrets: [
    { name: 'TELEGRAM_BOT_TOKEN', set: true, source: 'file', referenced_by: ['channels[0].options.bot_token_env'] },
    { name: 'GH_HOST', set: true, source: 'environment', referenced_by: [] },
  ],
}));

vi.mock('../../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../queries')>()),
  useSecrets: () => ({ data: { secrets: mocks.secrets }, isPending: false, isError: false, error: null, refetch: vi.fn() }),
  usePutSecret: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteSecret: () => ({ mutate: mocks.remove, isPending: false, variables: undefined }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SecretsPanel delete', () => {
  it('asks first, lists the settings that use the secret, and deletes only on the confirm button', () => {
    render(<SecretsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete TELEGRAM_BOT_TOKEN?' });
    expect(within(dialog).getByText('channels[0].options.bot_token_env')).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete TELEGRAM_BOT_TOKEN' }));
    expect(mocks.remove.mock.calls[0][0]).toBe('TELEGRAM_BOT_TOKEN');
  });

  it('closes the dialog on Keep without deleting', () => {
    render(<SecretsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep TELEGRAM_BOT_TOKEN' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('gives an environment secret no Delete button and says why', () => {
    render(<SecretsPanel />);
    const row = screen.getByText('GH_HOST').closest('tr') as HTMLElement;
    expect(within(row).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(within(row).getByText("Set in the daemon's own environment; it cannot be deleted here.")).toBeTruthy();
  });

  it('opens the value form as a password field, never a text field', () => {
    render(<SecretsPanel />);
    const row = screen.getByText('TELEGRAM_BOT_TOKEN').closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Replace' }));
    const input = screen.getByLabelText('New value for TELEGRAM_BOT_TOKEN') as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(input.autocomplete).toBe('new-password');
    expect(document.querySelectorAll('input[type="text"]')).toHaveLength(0);
  });
});
