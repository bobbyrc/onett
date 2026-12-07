import { describe, expect, it } from 'vitest';
import { splitAttemptNotes } from './attemptNotes';

describe('splitAttemptNotes', () => {
  it('leaves a body without headings alone', () => {
    expect(splitAttemptNotes('Do the thing.\n\n## Plan\nsteps')).toEqual({ body: 'Do the thing.\n\n## Plan\nsteps', notes: [] });
  });

  it('splits both heading kinds, keeping their order', () => {
    const raw = 'Spec\n\n## Attempt 1: CI failed: go-test\nlog one\n\n## Note from the owner\nTry again\n\n## Attempt 2: reviewer requested changes\n- a\n- b\n\n## Note from the orchestrator\nhi';
    expect(splitAttemptNotes(raw)).toEqual({
      body: 'Spec',
      notes: [
        { title: 'Attempt 1 · CI failed: go-test', text: 'log one' },
        { title: 'Note from the owner', text: 'Try again' },
        { title: 'Attempt 2 · reviewer requested changes', text: '- a\n- b' },
        { title: 'Note from the orchestrator', text: 'hi' },
      ],
    });
  });

  it('leaves a heading that is not at the start of a line in the body', () => {
    const raw = 'See ## Attempt 2: x for more\n  ## Note from the owner';
    expect(splitAttemptNotes(raw)).toEqual({ body: raw, notes: [] });
  });

  it('handles CRLF line endings', () => {
    const raw = 'Spec\r\n\r\n## Attempt 1: CI failed: lint\r\nlog\r\n';
    expect(splitAttemptNotes(raw)).toEqual({ body: 'Spec', notes: [{ title: 'Attempt 1 · CI failed: lint', text: 'log' }] });
  });

  it('returns an empty body when the text is only notes', () => {
    const out = splitAttemptNotes('## Note from the owner\nGo on.');
    expect(out.body).toBe('');
    expect(out.notes).toHaveLength(1);
  });
});
