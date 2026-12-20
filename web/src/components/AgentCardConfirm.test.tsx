// @vitest-environment jsdom
// The destructive actions on an agent card: delete and reset ask first in a dialog, remove
// asks with its own second click, and nobody without controls sees any of them.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentView } from '../types';
import { AgentCard, type AgentControls } from './AgentCard';

const agent = (over: Partial<AgentView> = {}): AgentView => ({
  name: 'senior-engineer',
  origin: 'builtin',
  disabled: false,
  harness: 'claude',
  harness_type: 'claude-code',
  harness_cli_found: true,
  model: '',
  prompt: 'builtin:senior-engineer',
  prompt_text: 'Instructions',
  prompt_updates: true,
  description: 'Implements changes.',
  args: [],
  kinds: [],
  uses: [],
  ...over,
});

const controls = (): AgentControls => ({ busy: false, onEdit: vi.fn(), onRemove: vi.fn(), onReset: vi.fn(), onRestore: vi.fn() });

afterEach(cleanup);

describe('AgentCard destructive actions', () => {
  it('asks in a dialog before deleting a custom agent', () => {
    const c = controls();
    render(<AgentCard agent={agent({ origin: 'custom' })} controls={c} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('dialog', { name: 'Delete Senior Engineer?' })).toBeInTheDocument();
    expect(c.onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete senior-engineer' }));
    expect(c.onRemove).toHaveBeenCalledTimes(1);
  });

  it('resets an edited agent only after the dialog is confirmed', async () => {
    const c = controls();
    render(<AgentCard agent={agent({ origin: 'edited', prompt_updates: false })} controls={c} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to built-in' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it as it is' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(c.onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to built-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset senior-engineer' }));
    expect(c.onReset).toHaveBeenCalledTimes(1);
  });

  it('removes a built-in agent on the second click, without a dialog', () => {
    const c = controls();
    render(<AgentCard agent={agent()} controls={c} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(c.onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm?' }));
    expect(c.onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers no removal for the chief of staff', () => {
    render(<AgentCard agent={agent({ name: 'chief-of-staff' })} controls={controls()} />);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.getByText('The chief of staff cannot be removed: chat needs it.')).toBeInTheDocument();
  });

  it('shows no control that changes an agent without controls', () => {
    const { container } = render(<AgentCard agent={agent({ origin: 'edited', prompt_updates: false })} />);
    for (const name of ['Edit', 'Remove', 'Delete', 'Restore', 'Reset to built-in']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(within(container).queryAllByRole('dialog')).toHaveLength(0);
  });

  it('compares the prompt and marks the lines that differ', () => {
    const { container } = render(
      <AgentCard
        agent={agent({
          origin: 'edited',
          prompt_updates: false,
          // Blank lines keep the prompt's lines apart: a single newline is a soft wrap and is joined.
          prompt_text: 'Keep.\n\nmine',
          builtin_prompt_text: 'Keep.\n\ntheirs',
        })}
      />,
    );
    fireEvent.click(screen.getByText('Role details'));
    fireEvent.click(screen.getByRole('button', { name: 'Compare with built-in' }));
    expect(screen.getByText('2 lines differ')).toBeInTheDocument();
    const added = container.querySelectorAll('.agent-line--added');
    expect(added).toHaveLength(1);
    expect(added[0].textContent).toBe('mine\n');
    const removed = container.querySelectorAll('.agent-line--removed');
    expect(removed).toHaveLength(1);
    expect(removed[0].textContent).toBe('theirs\n');
  });

  it('says Saved after a change to the agent was saved', () => {
    render(<AgentCard agent={agent()} saved />);
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });
});
