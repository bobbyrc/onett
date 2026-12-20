// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Headline } from '../lib/headline';
import { InboxHero } from './InboxHero';

afterEach(cleanup);

const base: Headline = {
  tone: 'warn',
  text: 'Two things need you',
  sub: '',
  line: { state: 'running', label: 'Line running', tone: 'info' },
  facts: ['5 in flight', '8 queued'],
};

describe('InboxHero', () => {
  it('says the words, with an Inbox prefix for screen readers', () => {
    render(<InboxHero headline={base} />);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toBe('Inbox: Two things need you');
    expect(screen.getByText('Inbox:', { exact: false }).className).toContain('sr-only');
  });

  it('shows each fact on one line, and leaves the line state to the top bar', () => {
    render(<InboxHero headline={base} />);
    expect(screen.queryByText('Line running')).toBeNull();
    expect(document.querySelector('.hero-sub')?.textContent).toContain('5 in flight · 8 queued');
  });

  it('shows the note only when there is one', () => {
    const { rerender } = render(<InboxHero headline={base} />);
    expect(document.querySelector('.hero-note')).toBeNull();
    rerender(<InboxHero headline={{ ...base, sub: 'The line is paused: no new runs start.' }} />);
    expect(screen.getByText('The line is paused: no new runs start.')).toBeTruthy();
  });
});
