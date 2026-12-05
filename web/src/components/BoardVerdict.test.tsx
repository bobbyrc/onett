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
  const verdict: Verdict = { lamp: 'stop', head: 'Work is stopped on onett', lead: '2 tasks on onett are blocked:', rest: 'Start there.', then: [], more: 0, tail: '' };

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

  it('names the needs that follow as links that scroll to their row', () => {
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    render(
      <div>
        <BoardVerdict
          verdict={{
            ...verdict,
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
      '2 tasks on onett are blocked: Start there. Then: Goal blocked on onett · Merge approval on onett … and 2 more. The line is paused: no new runs start.',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Merge approval on onett' }));
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('Merge approval: Add login');
  });
});
