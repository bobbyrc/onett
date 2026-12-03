import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import { orchestratorEntries } from './transcript';

const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'm1',
  conversation_id: 'c1',
  role: 'user',
  text: 'hi',
  created_at: '2026-01-01T00:00:00Z',
  ...over,
});

describe('orchestratorEntries turn_error', () => {
  it('shows a turn_error reply as a note with its hold, even when its run has a log', () => {
    const e = orchestratorEntries(
      [
        msg({ id: 'u', run_id: 'r1' }),
        msg({ id: 'a', role: 'assistant', kind: 'turn_error', text: 'Rate limited', run_id: 'r1', hold_until: '2026-01-01T01:00:00Z' }),
      ],
      { r1: [{ run_id: 'r1', seq: 1, time: '2026-01-01T00:00:01Z', kind: 'text', text: 'Rate limited' }] },
    );
    const note = e.find((x) => x.kind === 'turn_error');
    expect(note).toMatchObject({ messageId: 'a', text: 'Rate limited', holdUntil: '2026-01-01T01:00:00Z' });
  });

  it('shows a turn_error with no run', () => {
    const e = orchestratorEntries([msg({ id: 'a', role: 'assistant', kind: 'turn_error', text: 'Could not start' })], {});
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: 'turn_error', text: 'Could not start' });
  });
});
