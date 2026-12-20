// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../keys';
import type { LineToken } from '../lib/line';
import type { Deployment, ProjectView, Run } from '../types';
import { MovingList } from './MovingList';

let administer = true;
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => administer }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  administer = true;
});

const NOW = Date.parse('2026-05-01T12:00:00Z');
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
const deploy = (p: string, state: Deployment['state']): Deployment => ({
  id: `d-${p}`, project: p, ref: 'abc', provider_id: 'x', state, started_at: '2026-05-01T11:00:00Z', updated_at: '2026-05-01T11:30:00Z',
});

const show = (props: Partial<Parameters<typeof MovingList>[0]> & { deploys?: Deployment[] }) => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.deploymentList({ project: '' }), props.deploys ?? [deploy('zzz', 'healthy')]);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MovingList projects={props.projects} tokens={props.tokens ?? []} runs={props.runs ?? []} now={NOW} showProjectAction={props.showProjectAction ?? true} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

describe('MovingList', () => {
  it('lists projects A to Z with runs, task rows and the queued link', () => {
    show({
      projects: [project('beta'), project('alpha')],
      tokens: [token('t1', 'alpha'), token('t2', 'alpha', { state: 'queued', stage: 'queued', tone: 'muted' }), token('t3', 'alpha', { state: 'queued', stage: 'queued', tone: 'muted' }), token('t4', 'alpha', { state: 'queued', stage: 'queued', tone: 'muted' }), token('t5', 'beta')],
      runs: [run('r1', 't9', 'beta')],
    });
    const names = screen.getAllByRole('heading', { level: 3 }).map((h) => h.querySelector('a')?.textContent);
    expect(names).toEqual(['alpha', 'beta']);
    expect(screen.getByRole('link', { name: /Task t1/ }).getAttribute('href')).toBe('/tasks/t1');
    expect(screen.getByRole('link', { name: '3 queued' }).getAttribute('href')).toBe('/tasks?project=alpha&status=queued');
    expect(screen.getByRole('link', { name: 'Loading task…' }).getAttribute('href')).toBe('/runs/r1');
  });

  it('does not list a running task twice when its run is shown', () => {
    show({ projects: [project('alpha')], tokens: [token('t1', 'alpha', { stage: 'run' })], runs: [run('r1', 't1', 'alpha')] });
    expect(screen.queryByRole('link', { name: /Task t1/ })).toBeNull();
    expect(document.querySelectorAll('.run-item')).toHaveLength(1);
  });

  it('folds quiet projects into one line and says when nothing moves', () => {
    show({ projects: [project('alpha'), project('beta')] });
    expect(screen.getByText('Nothing is running or queued.')).toBeTruthy();
    const quiet = document.querySelector('.mv-quiet') as HTMLElement;
    expect(within(quiet).getByRole('link', { name: 'beta' })).toBeTruthy();
    expect(quiet.textContent).toContain('no work in flight');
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

  it('says No deployer when a project has none', () => {
    show({ projects: [project('alpha', { deploy: null })], tokens: [token('t1', 'alpha')] });
    expect(screen.getByText('No deployer')).toBeTruthy();
  });

  it('marks a rolled-back deploy as stopped', () => {
    show({ projects: [project('alpha')], tokens: [token('t1', 'alpha')], deploys: [deploy('alpha', 'rolled_back')] });
    expect(screen.getByText('Rolled back').className).toContain('tone-danger');
  });

  it('links a run with no task to its chat', () => {
    show({ projects: [project('alpha')], runs: [{ ...run('r2', '', 'alpha'), role: 'engineer' }] });
    expect(screen.getByRole('link', { name: 'Chat with Engineer' })).toBeTruthy();
  });
});
