// @vitest-environment jsdom
// While a turn runs, the composer names who is working and the Send button carries a visible word.
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComposerArea } from './Composer';
import { composerState } from '../lib/chatState';

afterEach(cleanup);

const NOTE = 'Implementer is working. A message you send now waits for its turn.';

function setup(props: Partial<React.ComponentProps<typeof ComposerArea>> = {}) {
  return render(
    <ComposerArea
      state={composerState({ canSend: true, viewer: false, working: false, queued: 0 })}
      working={false}
      draft=""
      onDraft={vi.fn()}
      onSend={vi.fn()}
      sending={false}
      onStop={vi.fn()}
      stopping={false}
      textareaRef={createRef<HTMLTextAreaElement>()}
      label="Message the implementer"
      who="Implementer"
      {...props}
    />,
  );
}

describe('Composer while a turn runs', () => {
  it('says who is working and that a message waits for its turn', () => {
    const { container } = setup({ working: true });
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(container.querySelector('form.composer')?.classList.contains('is-working')).toBe(true);
  });

  it('says nothing about working and has no working state when idle', () => {
    const { container } = setup({ working: false });
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(container.querySelector('form.composer')?.classList.contains('is-working')).toBe(false);
  });

  it('gives Send a visible word, and keeps its accessible name', () => {
    setup({ working: false, draft: 'hi', onStop: undefined });
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send.textContent).toContain('Send');
  });

  it('gives Stop a visible word and keeps its accessible name while working with an empty draft', () => {
    setup({ working: true, draft: '' });
    const stop = screen.getByRole('button', { name: 'Stop' });
    expect(stop.textContent).toContain('Stop');
  });
});
