// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Entry } from '../lib/transcript';
import { Transcript } from './Transcript';

const entries: Entry[] = [
  { id: 'm:a', kind: 'turn_error', text: 'The run stalled', time: '2026-01-01T00:00:00Z', messageId: 'a' },
];

describe('Transcript turn_error', () => {
  it.each(['conversation', 'terminal'] as const)('shows the note and the actions in %s view', (view) => {
    render(
      <Transcript entries={entries} view={view} agentLabel="Orchestrator" turnErrorActions={(id) => <button>Retry {id}</button>} />,
    );
    expect(screen.getByText('Turn stopped')).toBeTruthy();
    expect(screen.getByText('The run stalled')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry a' })).toBeTruthy();
  });

  it('draws no actions when the viewer cannot operate', () => {
    render(<Transcript entries={entries} view="conversation" agentLabel="Orchestrator" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
