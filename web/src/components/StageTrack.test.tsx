// @vitest-environment jsdom
// The two shapes of a task's stage track: the mini strip in a table row, and the full journey on
// a task's page, which draws a spark when the task moves to a later stage.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { journeyLabel, taskJourney, type Journey } from '../lib/taskJourney';
import { StageTrack } from './StageTrack';

afterEach(cleanup);

const review: Journey = taskJourney({ status: 'review', hasPR: true, merged: false });
const running: Journey = taskJourney({ status: 'running', hasPR: false, merged: false });

describe('StageTrack mini', () => {
  it('is an image labelled with the journey, with nine bars and the current one marked', () => {
    const { container } = render(<StageTrack journey={running} variant="mini" />);
    const strip = screen.getByRole('img', { name: journeyLabel(running) });
    expect(strip.querySelectorAll('i')).toHaveLength(9);
    expect(strip.querySelectorAll('i')[1].className).toBe('is-current');
    expect(container.querySelector('.stage-mini.is-moving')).not.toBeNull();
  });
});

describe('StageTrack full', () => {
  it('draws nine steps', () => {
    render(<StageTrack journey={review} variant="full" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
  });

  it('marks only the zone stages as current, so a review task has two', () => {
    render(<StageTrack journey={review} variant="full" />);
    const current = document.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(2);
    expect(current[0].textContent).toContain('CI');
    expect(current[1].textContent).toContain('Review');
  });

  it('has no spark on first render', () => {
    const { container } = render(<StageTrack journey={running} variant="full" />);
    expect(container.querySelector('.journey-spark')).toBeNull();
  });

  it('draws a spark after the stage moves, and keeps it on a re-render with the same journey', () => {
    const { container, rerender } = render(<StageTrack journey={running} variant="full" />);
    rerender(<StageTrack journey={review} variant="full" />);
    expect(container.querySelectorAll('.journey-spark')).toHaveLength(1);

    expect(() => rerender(<StageTrack journey={review} variant="full" />)).not.toThrow();
    expect(container.querySelectorAll('.journey-spark')).toHaveLength(1);
  });

  it('draws no spark when the stage changes as the data settles, but does after that', () => {
    const done: Journey = taskJourney({ status: 'done', hasPR: true, merged: true });
    const { container, rerender } = render(<StageTrack journey={running} variant="full" settled={false} />);
    rerender(<StageTrack journey={review} variant="full" settled />);
    expect(container.querySelector('.journey-spark')).toBeNull();

    rerender(<StageTrack journey={done} variant="full" settled />);
    expect(container.querySelector('.journey-spark')).not.toBeNull();
  });
});
