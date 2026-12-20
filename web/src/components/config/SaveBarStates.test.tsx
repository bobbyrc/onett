// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SaveBar, SavedBar } from './SaveBar';

afterEach(cleanup);

describe('SaveBar', () => {
  it('shows the label with Save and Discard', () => {
    render(<SaveBar label="2 unsaved changes" saving={false} onSave={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.getByText('2 unsaved changes')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy();
  });

  it('says Not saved when failed, and Show why jumps to the notes', () => {
    const show = vi.fn();
    render(<SaveBar label="2 unsaved changes" saving={false} failed onShowProblems={show} onSave={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.getByText('Not saved. 2 unsaved changes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show why' }));
    expect(show).toHaveBeenCalledOnce();
  });

  it('lists the pending edits under Review', () => {
    render(
      <SaveBar
        label="1 unsaved change"
        saving={false}
        review={[{ path: 'limits.max', from: '2', to: '5' }]}
        onSave={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );
    expect(screen.getByText('Review')).toBeTruthy();
    expect(screen.getByText('limits.max')).toBeTruthy();
    expect(screen.getByText('2').tagName).toBe('DEL');
    expect(screen.getByText('5').tagName).toBe('INS');
  });

  it('disables both buttons while saving', () => {
    render(<SaveBar label="1 unsaved change" saving onSave={vi.fn()} onDiscard={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Discard' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText('Saving…').length).toBeGreaterThan(0);
  });
});

describe('SavedBar', () => {
  it('says Saved and reloaded, and mentions a restart only when needed', () => {
    const { rerender } = render(<SavedBar restart={false} />);
    expect(screen.getByRole('status').textContent).toContain('Saved and reloaded.');
    expect(screen.queryByText(/need a restart/)).toBeNull();
    rerender(<SavedBar restart />);
    expect(screen.getByText(/need a restart/)).toBeTruthy();
  });
});
