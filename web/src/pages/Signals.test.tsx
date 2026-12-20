// @vitest-environment jsdom
// Tests for the Signals page: its table, its filter chips, and its empty, loading and error states.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signal } from '../types';
import { Signals } from './Signals';

// What each hook answers. Each test sets these before rendering.
const state = vi.hoisted(() => ({
  signals: { data: undefined as Signal[] | undefined, isSuccess: false, isError: false, error: null as unknown, refetch: vi.fn() },
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useSignals: () => state.signals,
  useProjects: () => ({ isSuccess: true, data: [{ name: 'onett' }], error: null }),
}));

const withTask: Signal = {
  id: 's1',
  project: 'onett',
  source: 'sentry',
  fingerprint: 'fp1',
  title: 'TypeError: boom',
  level: 'error',
  count: 1234,
  url: 'https://sentry.io/issues/1',
  culprit: 'app.handler',
  release: '1.2.3',
  first_seen: '2026-12-18T10:00:00Z',
  last_seen: '2026-12-19T09:00:00Z',
  task_id: 'task_01ABCDEFGH',
  created_at: '2026-12-18T10:00:00Z',
  updated_at: '2026-12-19T09:00:00Z',
};

const withoutTask: Signal = {
  id: 's2',
  project: 'onett',
  source: 'sentry',
  fingerprint: 'fp2',
  title: 'Slow query',
  level: 'warning',
  count: 2,
  url: 'javascript:alert(1)',
  first_seen: '2026-12-19T08:00:00Z',
  last_seen: '2026-12-19T08:30:00Z',
  created_at: '2026-12-19T08:00:00Z',
  updated_at: '2026-12-19T08:30:00Z',
};

// Shows the URL search string so a test can see what a chip wrote.
function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.search}</div>;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Where />
      <Signals />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.signals = { data: [withTask, withoutTask], isSuccess: true, isError: false, error: null, refetch: vi.fn() };
});

afterEach(cleanup);

describe('Signals table', () => {
  it('has the seven columns in order', () => {
    renderAt('/signals');
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['Title', 'Level', 'Events', 'First seen', 'Last seen', 'Project', 'What onett did']);
  });

  it('fills a row with its title link, culprit, release, level tag and formatted count', () => {
    renderAt('/signals');
    const row = screen.getByText('TypeError: boom').closest('tr') as HTMLElement;
    const link = within(row).getByRole('link', { name: 'TypeError: boom' });
    expect(link.getAttribute('href')).toBe('https://sentry.io/issues/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(within(row).getByText('app.handler').className).toBe('ops-sub mono');
    expect(within(row).getByText('release 1.2.3').className).toBe('ops-sub');
    const tag = within(row).getByText('error');
    expect(tag.className).toBe('tag tag-danger');
    expect(within(row).getByText('1,234').closest('td')?.className).toBe('ops-num');
    expect(within(row).getByText('sentry').className).toBe('ops-sub');
  });

  it('links the task and writes the no-task words for a row without one', () => {
    renderAt('/signals');
    const taskRow = screen.getByText('TypeError: boom').closest('tr') as HTMLElement;
    expect(taskRow.textContent).toContain('Opened task');
    expect(taskRow.querySelector('a[href^="/tasks/"]')?.getAttribute('href')).toBe('/tasks/task_01ABCDEFGH');
    const plainRow = screen.getByText('Slow query').closest('tr') as HTMLElement;
    expect(within(plainRow).getByText('No task opened').className).toBe('muted');
    // A warning is not in the red error set, so its tag has no danger class.
    expect(within(plainRow).getByText('warning').className).toBe('tag');
    // A URL that is not http(s) is not made into a link.
    expect(within(plainRow).queryByRole('link', { name: 'Slow query' })).toBeNull();
  });

  it('gives a row that just arrived the fx-enter class only after data changes', () => {
    const { rerender } = renderAt('/signals');
    expect(screen.getByText('Slow query').closest('tr')?.className).toBe('');
    state.signals = { ...state.signals, data: [withTask, withoutTask, { ...withoutTask, id: 's3', title: 'New one' }] };
    rerender(
      <MemoryRouter initialEntries={['/signals']}>
        <Where />
        <Signals />
      </MemoryRouter>,
    );
    expect(screen.getByText('New one').closest('tr')?.className).toBe('fx-enter');
  });
});

describe('Signals verdict and chips', () => {
  it('says how many signals there are and how many have a task', () => {
    renderAt('/signals');
    expect(screen.getByText('2 signals from production')).toBeTruthy();
    expect(screen.getByText('1 with a task · 1 with none')).toBeTruthy();
  });

  it('shows each choice with its count', () => {
    renderAt('/signals');
    const group = screen.getByRole('group', { name: 'Show' });
    expect(within(group).getByRole('button', { name: /All/ }).textContent).toBe('All 2');
    expect(within(group).getByRole('button', { name: /No task/ }).textContent).toBe('No task 1');
    expect(within(group).getByRole('button', { name: /Has a task/ }).textContent).toBe('Has a task 1');
  });

  it('filters the rows to those without a task, and writes the task param to the URL', () => {
    renderAt('/signals');
    fireEvent.click(screen.getByRole('button', { name: /No task/ }));
    expect(screen.queryByText('TypeError: boom')).toBeNull();
    expect(screen.getByText('Slow query')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toContain('task=none');
  });

  it('shows the newest 200 note when the list is full', () => {
    state.signals = { ...state.signals, data: Array.from({ length: 200 }, (_, i) => ({ ...withoutTask, id: `s${i}`, title: `Row ${i}` })) };
    renderAt('/signals');
    expect(screen.getByText('0 with a task · 200 with none · the newest 200')).toBeTruthy();
  });
});

describe('Signals empty and filtered-empty states', () => {
  it('explains where observers are set when there are no signals at all', () => {
    state.signals = { ...state.signals, data: [] };
    renderAt('/signals');
    expect(screen.getByText('No production signals. Observed errors appear here.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Config' }).getAttribute('href')).toBe('/config');
    expect(screen.queryByRole('button', { name: 'Show all projects' })).toBeNull();
  });

  it('offers to show all projects when the empty list is for one project', () => {
    state.signals = { ...state.signals, data: [] };
    renderAt('/signals?project=onett');
    expect(screen.getByText(/No production signals for this project\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(screen.getByTestId('where').textContent).not.toContain('project=');
  });

  it('says every signal has a task when the no-task filter hides them all, and clears it from the button', () => {
    state.signals = { ...state.signals, data: [withTask] };
    renderAt('/signals?task=none');
    expect(screen.getByText('Every signal has a task.')).toBeTruthy();
    expect(screen.queryByText('TypeError: boom')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all signals' }));
    expect(screen.getByText('TypeError: boom')).toBeTruthy();
  });

  it('says no signal has a task yet when the has-a-task filter hides them all', () => {
    state.signals = { ...state.signals, data: [withoutTask] };
    renderAt('/signals?task=has');
    expect(screen.getByText('No signal has a task yet.')).toBeTruthy();
  });
});

describe('Signals loading and error states', () => {
  it('shows the loading skeleton before data arrives', () => {
    state.signals = { data: undefined, isSuccess: false, isError: false, error: null, refetch: vi.fn() } as never;
    renderAt('/signals');
    expect(screen.getByText('Loading signals…')).toBeTruthy();
  });

  it('says onett cannot be reached and retries through refetch', () => {
    const refetch = vi.fn();
    state.signals = { data: undefined, isSuccess: false, isError: true, error: new Error('x'), refetch } as never;
    renderAt('/signals');
    expect(screen.getByText('Cannot reach onett.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
