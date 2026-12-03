// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Problem } from '../types';
import type { Need } from '../lib/needs';

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useTask: () => ({ data: undefined }),
}));
vi.mock('./RetryTasksButton', () => ({
  RetryTasksButton: ({ label }: { label: string }) => <button>{label}</button>,
}));

import { NeedRow } from './NeedRow';

const NOW = Date.parse('2026-11-05T12:00:00Z');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// jsdom has no layout, so stand in for the browser's measurement.
function overflowing(on: boolean) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(on ? 200 : 40);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
}

function renderProblem(problem: Problem) {
  const need: Need = { kind: 'problem', key: problem.key, project: problem.project, lamp: 'stop', since: problem.since, problem };
  render(
    <MemoryRouter>
      <NeedRow need={need} first={false} now={NOW} />
    </MemoryRouter>,
  );
  return document.querySelector('.ov-need-line') as HTMLElement;
}

const loopError: Problem = {
  kind: 'failing_loops',
  project: 'widgets',
  key: 'failing_loops:widgets',
  title: '',
  detail: 'exit status 4: To get started with GitHub CLI, please run: gh auth login\nAlternatively, populate the GH_TOKEN environment variable.',
  count: 2,
  since: at(30),
  loops: [{ name: 'issue_intake', fails: 2, since: at(30) }],
};

const goal: Problem = {
  kind: 'blocked_goal',
  project: 'widgets',
  key: 'blocked_goal:g1',
  title: 'Ship it',
  detail: 'The orchestrator made no progress on its last turn.',
  count: 1,
  since: at(30),
  goal_id: 'g1',
};

describe('NeedRow: clamped evidence', () => {
  it('has no toggle when the error fits', () => {
    overflowing(false);
    const line = renderProblem(loopError);
    expect(line.classList.contains('is-clamped')).toBe(true);
    expect(screen.queryByRole('button', { name: /error/ })).toBeNull();
  });

  it('opens and closes a long error with Show full error / Hide error', () => {
    overflowing(true);
    const line = renderProblem(loopError);
    const toggle = screen.getByRole('button', { name: 'Show full error' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(line.id);
    expect(line.classList.contains('is-clamped')).toBe(true);

    fireEvent.click(toggle);
    const hide = screen.getByRole('button', { name: 'Hide error' });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(line.classList.contains('is-clamped')).toBe(false);
    expect(line.textContent).toBe(loopError.detail);

    fireEvent.click(hide);
    expect(screen.getByRole('button', { name: 'Show full error' }).getAttribute('aria-expanded')).toBe('false');
    expect(line.classList.contains('is-clamped')).toBe(true);
  });

  it('is a real button, so the keyboard reaches it', () => {
    overflowing(true);
    renderProblem(loopError);
    const toggle = screen.getByRole('button', { name: 'Show full error' });
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('type')).toBe('button');
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
  });

  it('labels a reason toggle Show more / Show less', () => {
    overflowing(true);
    const line = renderProblem(goal);
    expect(line.classList.contains('mono')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('has no toggle for a short reason', () => {
    overflowing(false);
    renderProblem(goal);
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull();
  });
});
