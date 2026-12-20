// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LineToken } from '../lib/line';
import type { ProjectView, Run } from '../types';
import { MovingList } from './MovingList';

let administer = true;
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => administer }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  administer = true;
});

const project = (name: string, extra: Partial<ProjectView> = {}): ProjectView => ({
  name, repo: `owner/${name}`, path: `/tmp/${name}`, default_branch: 'main', policy: 'default',
  deploy: { provider: 'x' } as unknown as ProjectView['deploy'], observe: [], paused: false, paused_by: '',
  counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
  ...extra,
} as ProjectView);
const token = (id: string, p: string, extra: Partial<LineToken> = {}): LineToken => ({
  id, title: `Task ${id}`, project: p, stage: 'ci', state: 'moving', tone: 'info', words: 'Checks running', since: '2026-05-01T11:00:00Z', ...extra,
});
const run = (id: string, taskId: string, p: string): Run => ({
  id, task_id: taskId, project: p, role: 'coder', harness: 'claude', status: 'running',
  started_at: '2026-05-01T11:50:00Z', last_output_at: '2026-05-01T11:59:00Z', exit_code: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0,
} as Run);

const show = (props: Partial<Parameters<typeof MovingList>[0]>) => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MovingList projects={props.projects} tokens={props.tokens ?? []} runs={props.runs ?? []} showProjectAction={props.showProjectAction ?? true} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('MovingList', () => {
  it('lists projects A to Z as "project · n" with one row per task, queued ones included', () => {
    show({
      projects: [project('beta'), project('alpha')],
      tokens: [token('t1', 'alpha'), token('t2', 'alpha', { state: 'queued', stage: 'queued', tone: 'muted', words: 'Queued' }), token('t5', 'beta')],
      runs: [run('r1', 't5', 'beta')],
    });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['alpha · 2', 'beta · 1']);
    expect(screen.getByRole('link', { name: /Task t1/ }).getAttribute('href')).toBe('/tasks/t1');
    expect(screen.getByRole('link', { name: /Task t2.*Queued/ }).getAttribute('href')).toBe('/tasks/t2');
    // The run of a listed task is on that task's page, not a second row here; so is Cancel.
    expect(document.querySelectorAll('.mv-row')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('says when nothing moves', () => {
    show({ projects: [project('alpha'), project('beta')] });
    expect(screen.getByText('Nothing is running or queued.')).toBeTruthy();
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });

  it('explains an empty install by role', () => {
    const { unmount } = show({ projects: [] });
    expect(screen.getByText('Project activity appears here after you add a project.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add a project' }).getAttribute('href')).toBe('/projects?add=1');
    expect(document.body.textContent).not.toContain('onett project add');
    unmount();
    show({ projects: [], showProjectAction: false });
    expect(screen.queryByRole('link', { name: 'Add a project' })).toBeNull();
    cleanup();
    administer = false;
    show({ projects: [] });
    expect(screen.getByText('Project activity appears here after an owner adds a project.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add a project' })).toBeNull();
  });

  it('shows a chat turn as a row that opens its chat', () => {
    show({ projects: [project('alpha')], runs: [{ ...run('r2', '', 'alpha'), role: 'engineer', conversation_id: 'c1' } as Run] });
    expect(screen.getByRole('link', { name: /Chat with Engineer/ }).getAttribute('href')).toBe('/chat/c1');
  });
});
