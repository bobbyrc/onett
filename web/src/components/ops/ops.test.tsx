// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api';
import { FilterChips } from './FilterChips';
import { ListState } from './ListState';
import { Skeleton } from './Skeleton';
import { StatePill } from './StatePill';
import { Track } from './Track';

afterEach(cleanup);

describe('StatePill', () => {
  it('renders the word with its tone, and pulses the dot only when live', () => {
    const { container, rerender } = render(<StatePill tone="danger">failed</StatePill>);
    expect(screen.getByText('failed')).toBeTruthy();
    expect(container.querySelector('.pill')?.className).toBe('pill tone-danger');
    expect(container.querySelector('.dot')?.classList.contains('pulse')).toBe(false);
    rerender(
      <StatePill tone="info" live>
        running
      </StatePill>,
    );
    expect(container.querySelector('.dot')?.classList.contains('pulse')).toBe(true);
  });
});

describe('FilterChips', () => {
  const choices = [
    { value: 'all', label: 'All', count: 12 },
    { value: 'open', label: 'Open' },
  ];

  it('marks the chip that matches value as pressed, and calls onChange with the clicked value', () => {
    const onChange = vi.fn();
    render(<FilterChips label="Status" value="all" choices={choices} onChange={onChange} />);
    const group = screen.getByRole('group', { name: 'Status' });
    expect(group.className).toBe('chip-row');
    const all = screen.getByRole('button', { name: /All/ });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(all.classList.contains('chip-on')).toBe(true);
    expect(screen.getByRole('button', { name: 'Open' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onChange).toHaveBeenCalledWith('open');
  });

  it('shows a count in the chip-count span only when given one', () => {
    const { container } = render(<FilterChips label="Status" value="all" choices={choices} onChange={() => {}} />);
    const counts = container.querySelectorAll('.ops-chip-n');
    expect(counts).toHaveLength(1);
    expect(counts[0].textContent).toBe('12');
  });

  it('renders a segmented control with the on state on the matching button', () => {
    const { container } = render(<FilterChips label="View" value="open" choices={choices} onChange={() => {}} segmented />);
    expect(container.querySelector('.segmented')).not.toBeNull();
    expect(container.querySelector('button.on')?.textContent).toBe('Open');
  });
});

describe('Skeleton', () => {
  it('announces the loading state and draws the requested rows', () => {
    const { container } = render(<Skeleton what="signals" rows={3} />);
    expect(screen.getByRole('status').textContent).toContain('Loading signals…');
    expect(container.querySelectorAll('.ops-skel-row')).toHaveLength(3);
  });
});

describe('ListState', () => {
  const children = (data: number[]) => <ul>{data.map((n) => <li key={n}>{n}</li>)}</ul>;

  it('shows a skeleton before any data', () => {
    render(<ListState query={{}} what="signals">{children}</ListState>);
    expect(screen.getByRole('status').textContent).toContain('Loading signals…');
  });

  it('reads a plain error as unreachable and retries through refetch', () => {
    const refetch = vi.fn();
    render(<ListState query={{ isError: true, error: new Error('boom'), refetch }} what="signals">{children}</ListState>);
    expect(screen.getByText('Cannot reach onett.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('reads an API error with a status as a failed load', () => {
    render(<ListState query={{ isError: true, error: new ApiError(500, 'down') }} what="signals">{children}</ListState>);
    expect(screen.getByText('Could not load signals.')).toBeTruthy();
  });

  it('renders the list with no status note when the data is fine', () => {
    render(<ListState query={{ data: [1] }} what="signals">{children}</ListState>);
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps the list under a failure and says the last results are shown', () => {
    render(
      <ListState query={{ data: [1], isError: true, error: new Error('x') }} what="signals">
        {children}
      </ListState>,
    );
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('Showing the last loaded results.')).toBeTruthy();
  });

  it('reads a paused query as unreachable', () => {
    render(<ListState query={{ fetchStatus: 'paused' }} what="signals">{children}</ListState>);
    expect(screen.getByText('Cannot reach onett.')).toBeTruthy();
  });
});

describe('Track', () => {
  it('draws one step per stage with its state, a moving belt, a live mark and the state words', () => {
    const { container } = render(
      <Track
        label="Release"
        steps={[
          { label: 'Deploy', state: 'done', belt: 'moving' },
          { label: 'Check', state: 'now', belt: 'todo' },
          { label: 'Ship', state: 'todo' },
        ]}
      />,
    );
    const steps = container.querySelectorAll('li.ops-track-step');
    expect(steps).toHaveLength(3);
    expect(steps[0].getAttribute('data-state')).toBe('done');
    expect(steps[1].getAttribute('data-state')).toBe('now');
    expect(container.querySelector('.ops-track-belt[data-belt="moving"]')).not.toBeNull();
    expect(container.querySelector('.ops-mark.fx-live')).not.toBeNull();
    expect(screen.getByText(': done', { exact: false }).className).toBe('sr-only');
    expect(screen.getByText('Deploy', { exact: false }).textContent).toBe('Deploy: done');
  });
});
