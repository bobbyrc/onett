// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Verdict } from '../lib/verdict';

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useControl: () => ({ data: { paused: false } }),
  useProjects: () => ({ data: [], isSuccess: true }),
  useStats: () => ({ data: undefined }),
  useTogglePause: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
vi.mock('../auth', () => ({ useCan: () => true }));

import { BoardVerdict } from './BoardVerdict';

afterEach(cleanup);

describe('BoardVerdict', () => {
  const verdict: Verdict = { lamp: 'stop', head: 'Work is stopped on onett', lead: '2 tasks on onett are blocked:', rest: 'Start there.', first: null, then: [], more: 0, tail: '' };

  it('shows the headline, the bold lead, the rest of the sentence and the lamp', () => {
    const { container } = render(<BoardVerdict verdict={verdict} />);
    expect(screen.getByRole('heading', { name: 'Work is stopped on onett' })).toBeTruthy();
    expect(screen.getByText('2 tasks on onett are blocked:').tagName).toBe('B');
    expect(document.querySelector('.ov-verdict-text')?.textContent).toBe('2 tasks on onett are blocked: Start there.');
    expect(container.querySelector('.ov-verdict-head .lamp')?.classList.contains('lamp-stop')).toBe(true);
  });

  it('renders the line window beside the sentence', () => {
    render(<BoardVerdict verdict={verdict} />);
    expect(screen.getByText('Line ready')).toBeTruthy();
  });

  it('links to and focuses the first row even when it is the only need', () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    render(
      <div>
        <BoardVerdict verdict={{ ...verdict, first: { label: 'First item', target: 'need-first' } }} />
        <div id="need-first"><p className="ov-need-title"><a href="/tasks/t1">Blocked: Fix login</a></p></div>
      </div>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Go to first item' }));
    expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('Blocked: Fix login');
  });

  it('names the needs that follow as links that scroll to their row', () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    render(
      <div>
        <BoardVerdict
          verdict={{
            ...verdict,
            first: { label: 'First item', target: 'need-first' },
            then: [
              { label: 'Goal blocked on onett', target: 'need-g' },
              { label: 'Merge approval on onett', target: 'need-a' },
            ],
            more: 2,
            tail: 'The line is paused: no new runs start.',
          }}
        />
        <div id="need-a">
          <p className="ov-need-title">
            <a href="/tasks/t1">Merge approval: Add login</a>
          </p>
        </div>
      </div>,
    );
    expect(document.querySelector('.ov-verdict-text')?.textContent).toBe(
      '2 tasks on onett are blocked: Start there. Go to first item Also needs attention: Goal blocked on onett · Merge approval on onett … and 2 more below. The line is paused: no new runs start.',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Merge approval on onett' }));
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('Merge approval: Add login');
  });
});
