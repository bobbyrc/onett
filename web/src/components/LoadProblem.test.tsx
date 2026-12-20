// @vitest-environment jsdom
// A failed request shows the way out: when onett cannot be reached, what is on screen or what is
// missing; a refusal shows the server's own words. "Try again" calls back in every case.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { LoadProblem } from './LoadProblem';

afterEach(cleanup);

const props = (error: unknown, hasData: boolean, onRetry = vi.fn()) => ({
  error,
  hasData,
  stale: 'Showing the last tasks we loaded.',
  missing: 'The tasks are not loaded.',
  onRetry,
});

describe('LoadProblem', () => {
  it('renders nothing without an error', () => {
    const { container } = render(<LoadProblem {...props(undefined, true)} />);
    expect(container.firstChild).toBeNull();
  });

  it('says what is still on screen when onett is unreachable and there is data', () => {
    render(<LoadProblem {...props(new TypeError('Failed to fetch'), true)} />);
    expect(screen.getByText('Showing the last tasks we loaded.')).toBeTruthy();
    expect(screen.queryByText('The tasks are not loaded.')).toBeNull();
    expect(screen.queryByText('Failed to fetch')).toBeNull();
  });

  it('says what is missing when onett is unreachable and there is no data', () => {
    render(<LoadProblem {...props(new TypeError('Failed to fetch'), false)} />);
    expect(screen.getByText('The tasks are not loaded.')).toBeTruthy();
    expect(screen.queryByText('Showing the last tasks we loaded.')).toBeNull();
  });

  it('shows the server text for a refusal, not the unreachable copy', () => {
    render(<LoadProblem {...props(new ApiError(403, 'owner only'), true)} />);
    expect(screen.getByText('owner only')).toBeTruthy();
    expect(screen.queryByText('Showing the last tasks we loaded.')).toBeNull();
  });

  it('calls onRetry from Try again', () => {
    const onRetry = vi.fn();
    render(<LoadProblem {...props(new ApiError(403, 'owner only'), true, onRetry)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
