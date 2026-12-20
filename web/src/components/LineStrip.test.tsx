// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LineToken } from '../lib/line';
import { LineStrip } from './LineStrip';

afterEach(cleanup);

const token = (id: string, patch: Partial<LineToken> = {}): LineToken => ({
  id, title: `Task ${id}`, project: 'alpha', stage: 'ci', state: 'moving', tone: 'info', words: 'Checks running', since: '2026-01-01T00:00:00Z', ...patch,
});

const props = { tokens: [] as LineToken[], shipped: { count: 0, capped: false } as { count: number; capped: boolean } | undefined, stage: '', onStage: () => {}, open: false, onOpen: () => {}, teaching: false, paused: false, stale: false, ready: true };
const show = (over: Partial<typeof props> = {}) =>
  render(
    <MemoryRouter>
      <LineStrip {...props} {...over} />
    </MemoryRouter>,
  );
const cell = (key: string) => document.querySelector(`li[data-stage="${key}"]`) as HTMLElement;

describe('LineStrip', () => {
  it('shows nine stage buttons with a count each', () => {
    show({ tokens: [token('a'), token('b'), token('c', { stage: 'run' })] });
    const names = ['Queued', 'Agent run', 'PR open', 'CI', 'Review', 'Merge', 'Deploy', 'Health check', 'Shipped today'];
    expect(document.querySelectorAll('.line-btn')).toHaveLength(9);
    for (const name of names) expect(screen.getByText(name)).toBeTruthy();
    expect(within(cell('ci')).getByText('2')).toBeTruthy();
    expect(within(cell('run')).getByText('1')).toBeTruthy();
  });

  it('says how many are stopped and how many are for you, and holds the approval caption', () => {
    show({ tokens: [token('a', { stage: 'deploy', state: 'blocked', tone: 'danger' }), token('b', { stage: 'merge', state: 'waiting', tone: 'accent' }), token('c', { stage: 'merge', state: 'waiting', tone: 'accent' })] });
    expect(within(cell('deploy')).getByText('1 stopped')).toBeTruthy();
    expect(within(cell('merge')).getByText('2 for you')).toBeTruthy();
    // What a stage says belongs to the open track: closed, the strip is counts only.
    expect(within(cell('merge')).queryByText('Needs your approval')).toBeNull();
    cleanup();
    show({ open: true, tokens: [token('b', { stage: 'merge', state: 'waiting', tone: 'accent' })] });
    expect(within(cell('merge')).getByText('Needs your approval')).toBeTruthy();
  });

  it('shows a dash for an unknown shipped count and a plus for a capped one', () => {
    const { unmount } = show({ shipped: undefined });
    expect(within(cell('done')).getByText('—')).toBeTruthy();
    unmount();
    show({ shipped: { count: 3, capped: true } });
    expect(within(cell('done')).getByText('3+')).toBeTruthy();
  });

  it('opens a stage, and closes it again when it is clicked once more', () => {
    const onStage = vi.fn();
    const { unmount } = show({ onStage });
    fireEvent.click(within(cell('ci')).getByRole('button'));
    expect(onStage).toHaveBeenCalledWith('ci');
    unmount();
    const again = vi.fn();
    show({ onStage: again, stage: 'ci' });
    fireEvent.click(within(cell('ci')).getByRole('button'));
    expect(again).toHaveBeenCalledWith('');
  });

  it('lists the tasks at the chosen stage with links', () => {
    show({ stage: 'ci', tokens: [token('a'), token('b'), token('c', { stage: 'run' })] });
    const list = screen.getByRole('region', { name: 'CI: tasks' });
    expect(within(list).getByText('CI: 2 tasks')).toBeTruthy();
    expect(within(list).getByRole('link', { name: /Task a/ }).getAttribute('href')).toBe('/tasks/a');
    expect(within(list).getByRole('link', { name: /Task b/ }).getAttribute('href')).toBe('/tasks/b');
    expect(within(list).queryByText(/Task c/)).toBeNull();
  });

  it('says so when a chosen stage is empty', () => {
    show({ stage: 'review' });
    expect(screen.getByText('Review: nothing here right now.')).toBeTruthy();
  });

  it('puts one token per active task on the opened track, in its column, with a +n more for a full cell', () => {
    const crowd = ['a', 'b', 'c', 'd', 'e'].map((id) => token(id, { stage: 'review' }));
    show({ open: true, tokens: [...crowd, token('f', { stage: 'run' })] });
    const tks = [...document.querySelectorAll('.track a.tk')] as HTMLElement[];
    expect(tks).toHaveLength(6);
    expect(tks.find((el) => el.getAttribute('href') === '/tasks/f')!.style.getPropertyValue('--col')).toBe('1');
    expect(tks.find((el) => el.getAttribute('href') === '/tasks/a')!.style.getPropertyValue('--col')).toBe('4');
    expect(screen.getByRole('button', { name: '+3 more' })).toBeTruthy();
  });

  it('says what each stage does while teaching', () => {
    show({ teaching: true });
    expect(screen.getByText('Waiting for a free agent')).toBeTruthy();
    expect(document.querySelector('.line')!.className).toContain('is-teaching');
  });

  it('raises no caption for tokens that arrive after an empty, not-ready render', () => {
    const view = show({ ready: false });
    const again = (over: Partial<typeof props>) =>
      view.rerender(
        <MemoryRouter>
          <LineStrip {...props} {...over} />
        </MemoryRouter>,
      );
    again({ ready: true, tokens: [token('a', { stage: 'merge', state: 'waiting', tone: 'accent' })] });
    expect(document.querySelector('.line-cap.is-say')).toBeNull();
    expect(document.querySelector('.line-n.is-bump')).toBeNull();
  });
});
