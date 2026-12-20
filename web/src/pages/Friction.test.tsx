// @vitest-environment jsdom
// Tests for the Friction page: its table, its issue chips, and its empty, loading and error states.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Friction } from '../types';
import { Friction as FrictionPage } from './Friction';

// What each hook answers. Each test sets these before rendering.
const state = vi.hoisted(() => ({
  friction: { data: undefined as Friction[] | undefined, isSuccess: false, isError: false, error: null as unknown, refetch: vi.fn() },
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useFriction: () => state.friction,
  useProjects: () => ({ isSuccess: true, data: [{ name: 'onett' }], error: null }),
}));

// Open, filed as issue 12, reported from a run.
const openFiled: Friction = {
  id: 'f1',
  project: 'onett',
  run_id: 'run_01ABCDEFGH',
  title: 'Slow CI',
  body: 'Checks take ten minutes',
  fingerprint: 'fp1',
  count: 3,
  issue_url: 'https://github.com/bobbyrc/onett/issues/12',
  issue_state: 'open',
  issue: 12,
  created_at: '2026-12-18T10:00:00Z',
  updated_at: '2026-12-19T09:00:00Z',
};

// Open, not filed as an issue.
const openNotFiled: Friction = {
  id: 'f2',
  project: 'onett',
  title: 'Confusing flag',
  body: '',
  fingerprint: 'fp2',
  count: 1,
  created_at: '2026-12-19T08:00:00Z',
  updated_at: '2026-12-19T08:00:00Z',
};

// Closed, filed as issue 9.
const closedFiled: Friction = {
  id: 'f3',
  project: 'onett',
  title: 'Old thing',
  body: '',
  fingerprint: 'fp3',
  count: 5,
  issue_url: 'https://github.com/bobbyrc/onett/issues/9',
  issue_state: 'closed',
  issue: 9,
  created_at: '2026-12-10T08:00:00Z',
  updated_at: '2026-12-11T08:00:00Z',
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
      <FrictionPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.friction = { data: [openFiled, openNotFiled, closedFiled], isSuccess: true, isError: false, error: null, refetch: vi.fn() };
});

afterEach(cleanup);

describe('Friction table', () => {
  it('has the seven columns in order', () => {
    renderAt('/friction');
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['Report', 'Project', 'Times reported', 'Where it went', 'From run', 'First reported', 'Last reported']);
  });

  it('fills a filed row with its issue link, open pill, run link and formatted count', () => {
    renderAt('/friction');
    const row = screen.getByText('Slow CI').closest('tr') as HTMLElement;
    expect(within(row).getByText('Slow CI').className).toBe('ops-name');
    expect(within(row).getByText('3').className).toBe('ops-num');
    expect(row.querySelector('td.ops-num')?.textContent).toBe('3');
    const issue = within(row).getByRole('link', { name: 'Issue #12' });
    expect(issue.getAttribute('href')).toBe('https://github.com/bobbyrc/onett/issues/12');
    expect(issue.getAttribute('target')).toBe('_blank');
    expect(within(row).getByText('open').className).toBe('pill tone-muted');
    expect(row.querySelector('a[href="/runs/run_01ABCDEFGH"]')).not.toBeNull();
  });

  it('writes Not filed for a row with no issue link and no run link', () => {
    renderAt('/friction');
    const row = screen.getByText('Confusing flag').closest('tr') as HTMLElement;
    expect(within(row).getByText('Not filed').className).toBe('muted');
    expect(within(row).queryByRole('link', { name: /Issue/ })).toBeNull();
    expect(row.querySelector('a[href^="/runs/"]')).toBeNull();
  });

  it('shows a closed issue with the closed pill', () => {
    renderAt('/friction?issue=all');
    const row = screen.getByText('Old thing').closest('tr') as HTMLElement;
    expect(within(row).getByText('closed').className).toBe('pill tone-ok');
    expect(within(row).getByRole('link', { name: 'Issue #9' }).getAttribute('href')).toBe('https://github.com/bobbyrc/onett/issues/9');
  });
});

describe('Friction verdict and chips', () => {
  it('says how many open reports there are, how many are not filed, and how many are closed', () => {
    renderAt('/friction');
    expect(screen.getByText('2 open friction reports')).toBeTruthy();
    expect(screen.getByText('1 not filed as an issue · 1 closed')).toBeTruthy();
  });

  it('shows Open as the default with the count of each choice', () => {
    renderAt('/friction');
    const group = screen.getByRole('group', { name: 'Issue' });
    expect(group.className).toBe('segmented');
    expect(within(group).getByRole('button', { name: /Open/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(group).getByRole('button', { name: /Open/ }).textContent).toBe('Open 2');
    expect(within(group).getByRole('button', { name: /All/ }).textContent).toBe('All 3');
    expect(within(group).getByRole('button', { name: /Closed/ }).textContent).toBe('Closed 1');
    expect(screen.queryByText('Old thing')).toBeNull();
  });

  it('filters to closed reports when Closed is pressed, and writes the issue param to the URL', () => {
    renderAt('/friction');
    fireEvent.click(screen.getByRole('button', { name: /Closed/ }));
    expect(screen.getByText('Old thing')).toBeTruthy();
    expect(screen.queryByText('Slow CI')).toBeNull();
    expect(screen.getByTestId('where').textContent).toContain('issue=closed');
  });
});

describe('Friction empty and filtered-empty states', () => {
  it('says no friction is reported at all when the list is empty', () => {
    state.friction = { ...state.friction, data: [] };
    renderAt('/friction');
    expect(screen.getByText('No friction reported. Agents report what slows them down here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all projects' })).toBeNull();
  });

  it('offers to show all projects when the empty list is for one project', () => {
    state.friction = { ...state.friction, data: [] };
    renderAt('/friction?project=onett');
    expect(screen.getByText('No friction reported for this project.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(screen.getByTestId('where').textContent).not.toContain('project=');
  });

  it('says no open reports and offers to show all when the open filter hides everything', () => {
    state.friction = { ...state.friction, data: [closedFiled] };
    renderAt('/friction');
    expect(screen.getByText('No open friction reports.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all reports' }));
    expect(screen.getByText('Old thing')).toBeTruthy();
  });

  it('says no closed reports when the closed filter hides everything', () => {
    state.friction = { ...state.friction, data: [openFiled] };
    renderAt('/friction?issue=closed');
    expect(screen.getByText('No closed friction reports.')).toBeTruthy();
  });
});

describe('Friction loading and error states', () => {
  it('shows the loading skeleton before data arrives', () => {
    state.friction = { data: undefined, isSuccess: false, isError: false, error: null, refetch: vi.fn() } as never;
    renderAt('/friction');
    expect(screen.getByText('Loading friction reports…')).toBeTruthy();
  });

  it('says onett cannot be reached and retries through refetch', () => {
    const refetch = vi.fn();
    state.friction = { data: undefined, isSuccess: false, isError: true, error: new Error('x'), refetch } as never;
    renderAt('/friction');
    expect(screen.getByText('Cannot reach onett.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
