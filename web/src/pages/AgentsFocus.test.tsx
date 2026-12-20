// @vitest-environment jsdom
// Closing the agent editor (Cancel) hands focus back to the control it was opened from: the
// agent's Edit button, or New agent. Without this, focus falls to the page body.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentView } from '../types';

const mocks = vi.hoisted(() => ({
  agents: {} as Record<string, unknown>,
  doc: {} as Record<string, unknown>,
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useAgents: () => mocks.agents,
  useConfigDocument: () => mocks.doc,
  useSaveConfigDocument: () => ({ mutate: vi.fn(), isPending: false }),
  useConfig: () => ({ data: { harnesses: { claude: { type: 'claude-code' } } } }),
}));

vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: () => true,
}));

import { Agents } from './Agents';

const agent = (name: string): AgentView => ({
  name,
  origin: 'builtin',
  disabled: false,
  harness: 'claude',
  harness_type: 'claude-code',
  harness_cli_found: true,
  model: '',
  prompt: `builtin:${name}`,
  prompt_text: 'Instructions',
  prompt_updates: true,
  description: 'Does work.',
  args: [],
  kinds: [],
  uses: [],
});

const row = (name: string) => document.querySelector(`[data-agent="${name}"]`) as HTMLElement;

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  mocks.agents = { data: [agent('reviewer'), agent('senior-engineer')], isSuccess: true, isPending: false, error: null, refetch: vi.fn() };
  mocks.doc = {
    data: { version: 'v1', document: { agents: {} }, default_routing: {}, harness_choices: {} },
    error: null,
    refetch: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
});

describe('Agents page focus', () => {
  it('returns focus to the Edit button of the agent being edited when the editor is cancelled', async () => {
    render(<Agents />);
    fireEvent.click(within(row('reviewer')).getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(within(row('reviewer')).getByRole('button', { name: 'Edit' })));
  });

  it('returns focus to New agent when the new-agent editor is cancelled', async () => {
    render(<Agents />);
    fireEvent.click(screen.getByRole('button', { name: 'New agent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New agent' })));
  });
});
