// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../lib/transcript';
import { Transcript } from './Transcript';

afterEach(cleanup);

const entry = (over: Partial<Extract<Entry, { kind: 'turn_error' }>> = {}): Entry => ({
  id: 'm:a', kind: 'turn_error', text: 'agent exited with code 1', time: '2026-01-01T00:00:00Z',
  cause: 'failed', agent: 'orchestrator', messageId: 'a', ...over,
});

describe('Transcript turn_error', () => {
  it.each(['conversation', 'terminal'] as const)('shows the lamp word, sentence and actions in %s view', (view) => {
    render(
      <Transcript entries={[entry()]} view={view} agentLabel="Orchestrator" turnErrorActions={(n) => <button>Retry {n.messageId}</button>} />,
    );
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText(/The orchestrator stopped with an error\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry a' })).toBeTruthy();
  });

  it('keeps the raw error behind Details', () => {
    render(<Transcript entries={[entry()]} view="conversation" agentLabel="Orchestrator" />);
    const details = screen.getByText('Details').closest('details');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain('agent exited with code 1');
  });

  it('uses the Call Yellow lamp and the word for a rate limit, with the task agent named for a failure', () => {
    const { container, rerender } = render(
      <Transcript entries={[entry({ cause: 'rate_limited', harness: 'claude' })]} view="conversation" agentLabel="Orchestrator" />,
    );
    expect(screen.getByText('Rate limited')).toBeTruthy();
    expect(screen.getByText('claude hit its rate limit. Try again later.')).toBeTruthy();
    expect(container.querySelector('.tr-turn-lamp-limited')).not.toBeNull();
    rerender(<Transcript entries={[entry({ agent: 'senior engineer' })]} view="conversation" agentLabel="Senior engineer" />);
    expect(screen.getByText('The senior engineer stopped with an error.')).toBeTruthy();
    expect(container.querySelector('.tr-turn-lamp-danger')).not.toBeNull();
  });

  it('draws no actions when the caller gives none', () => {
    render(<Transcript entries={[entry()]} view="conversation" agentLabel="Orchestrator" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
