// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AgentView } from '../types';
import { AgentCard } from './AgentCard';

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

describe('AgentCard diagnostics', () => {
  it('shows enabled status, provenance, and execution checks before collapsed role details', () => {
    render(<AgentCard agent={agent({ context: ['AGENTS.md'], tools: ['Read'] })} />);
    expect(screen.getByText('built-in')).toBeInTheDocument();
    expect(screen.getByText('Enabled')).toBeInTheDocument();
    expect(screen.getByText('Harness:').parentElement).toHaveTextContent('Harness: claude (claude-code)');
    expect(screen.getByText('Model:').parentElement).toHaveTextContent('Model: Harness default');
    expect(screen.getByText('Command found')).toBeInTheDocument();
    expect(screen.getByText('AGENTS.md')).not.toBeVisible();
    expect(screen.getByText('Role details')).toBeInTheDocument();
  });

  it('explains a missing command, but does not treat an unknown or legacy lookup as success', () => {
    const { rerender } = render(<AgentCard agent={agent({ harness_cli_found: false })} />);
    expect(screen.getByText('Command missing')).toBeInTheDocument();
    rerender(<AgentCard agent={agent({ harness_type: 'future-adapter', harness_cli_found: true })} />);
    expect(screen.getByText('Command check unavailable')).toBeInTheDocument();
    rerender(<AgentCard agent={agent({ harness_cli_found: undefined })} />);
    expect(screen.getByText('Command check unavailable')).toBeInTheDocument();
  });

  it('explains that the configured command is missing and lets the owner check again', () => {
    const onCheckAgain = vi.fn();
    render(
      <AgentCard
        agent={agent({ harness_type: 'codex', harness_cli_found: false })}
        controls={{ busy: false, onEdit: vi.fn(), onRemove: vi.fn(), onReset: vi.fn(), onRestore: vi.fn(), onCheckAgain }}
      />,
    );
    expect(screen.getByText(/cannot find the configured command for this harness/)).toBeInTheDocument();
    expect(screen.queryByText(/Install Codex/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(onCheckAgain).toHaveBeenCalledOnce();
  });

  it('labels the source-confirmed commandless adapter and omits execution checks for removed roles', () => {
    const { rerender } = render(<AgentCard agent={agent({ harness: 'fake', harness_type: 'fake' })} />);
    expect(screen.getByText('No external command required')).toBeInTheDocument();
    rerender(<AgentCard agent={agent({ disabled: true, harness_cli_found: false })} />);
    expect(screen.getByText('Role removed')).toBeInTheDocument();
    expect(screen.queryByText('Command missing')).not.toBeInTheDocument();
  });

  it('prefers the redacted command diagnostic over legacy fields', () => {
    render(<AgentCard agent={agent({ harness_type: '***', harness_cli_found: undefined, harness_command_check: 'found' })} />);
    expect(screen.getByText('Command found')).toBeInTheDocument();
    expect(screen.queryByText('***')).not.toBeInTheDocument();
  });

  it('shows prompt failure details in a disclosure above role details', () => {
    render(<AgentCard agent={agent({ prompt_error: 'prompt file is missing' })} />);
    expect(screen.getByText('Prompt could not be loaded')).toBeInTheDocument();
    expect(screen.getByText('Show details')).toBeInTheDocument();
    expect(screen.getByText('prompt file is missing')).not.toBeVisible();
  });

  it('returns to a normal grid span when role details close after expanding the prompt', async () => {
    const prompt = Array.from({ length: 12 }, (_, i) => `# Instruction ${i + 1}`).join('\n');
    const { container } = render(<AgentCard agent={agent({ prompt_text: prompt })} />);
    const card = container.querySelector('article.agent-card')!;
    const roleDetails = screen.getByText('Role details');

    fireEvent.click(roleDetails);
    await waitFor(() => expect(roleDetails.parentElement).toHaveAttribute('open'));
    fireEvent.click(screen.getByRole('button', { name: 'Show full prompt' }));
    expect(card).toHaveClass('agent-card--wide');

    fireEvent.click(roleDetails);
    await waitFor(() => expect(roleDetails.parentElement).not.toHaveAttribute('open'));
    expect(card).not.toHaveClass('agent-card--wide');
  });
});
