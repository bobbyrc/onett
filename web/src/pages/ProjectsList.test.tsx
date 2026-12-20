// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { Projects } from './Projects';
import type { Deployment, ProjectCounts, ProjectView } from '../types';

const perm = vi.hoisted(() => ({ administer: true }));

const loaded = { isSuccess: true, isPending: false, isError: false, error: null, dataUpdatedAt: 0 };
let projects: { data: ProjectView[] | undefined; isPending: boolean; isSuccess: boolean; isError: boolean; error: null; dataUpdatedAt: number };
let deployments: { data: Deployment[] | undefined; isPending: boolean; isError: boolean; error: null };

vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: (action: string) => action !== 'administer' || perm.administer,
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useProjects: () => projects,
  useLoops: () => ({ ...loaded, data: [] }),
  useDeployments: () => deployments,
  useSetProjectPaused: () => ({ mutate: () => {}, isPending: false, error: null, variables: undefined }),
  useDeleteProject: () => ({ mutate: () => {}, isPending: false, error: null }),
}));

afterEach(() => {
  cleanup();
  perm.administer = true;
});

const counts = (extra: Partial<ProjectCounts> = {}): ProjectCounts => ({
  queued: 0,
  running: 0,
  review: 0,
  awaiting_approval: 0,
  blocked: 0,
  ...extra,
});

const onett: ProjectView = {
  name: 'onett',
  repo: 'bobbyrc/onett',
  path: '/work/onett',
  default_branch: 'main',
  policy: '',
  deploy: { type: 'local', verify_for: '5m' },
  observe: [],
  paused: false,
  paused_by: '',
  counts: counts({ blocked: 1 }),
};
const site: ProjectView = {
  name: 'site',
  repo: '',
  path: '/work/site',
  default_branch: 'main',
  policy: '',
  deploy: null,
  observe: [],
  paused: true,
  paused_by: 'owner',
  counts: counts(),
};
const api: ProjectView = {
  name: 'api',
  repo: '',
  path: '/work/api',
  default_branch: 'main',
  policy: '',
  deploy: { type: 'local', verify_for: '5m' },
  observe: [],
  paused: false,
  paused_by: '',
  counts: counts(),
};

const healthy: Deployment = {
  id: 'd1',
  project: 'onett',
  ref: 'abc123',
  provider_id: 'local',
  state: 'healthy',
  started_at: '2026-10-27T12:00:00Z',
  updated_at: '2026-10-27T12:05:00Z',
};

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/projects']}>
        <Projects />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const loadedProjects = (list: ProjectView[]) => {
  projects = { data: list, isPending: false, isSuccess: true, isError: false, error: null, dataUpdatedAt: 0 };
};

describe('Projects page', () => {
  it('shows one row per project, with its state and its counts', () => {
    loadedProjects([onett, site, api]);
    deployments = { data: [healthy], isPending: false, isError: false, error: null };
    renderPage();

    const onettRow = screen.getByRole('article', { name: 'onett' });
    expect(within(onettRow).getByText('1 blocked')).toBeTruthy();
    expect(screen.getByRole('article', { name: 'site' })).toBeTruthy();
    expect(screen.getByRole('article', { name: 'api' })).toBeTruthy();
  });

  it('links a non-zero count to its tasks and leaves a zero count as plain text', () => {
    loadedProjects([onett, site]);
    deployments = { data: [healthy], isPending: false, isError: false, error: null };
    renderPage();

    const blocked = within(screen.getByRole('article', { name: 'onett' })).getByText('blocked', {
      selector: '.project-count-label',
    });
    expect(blocked.closest('a')?.getAttribute('href')).toBe('/tasks?project=onett&status=blocked');

    const siteBlocked = within(screen.getByRole('article', { name: 'site' })).getByText('blocked', {
      selector: '.project-count-label',
    });
    expect(siteBlocked.closest('a')).toBeNull();
  });

  it('says the state of a paused project and offers Resume', () => {
    loadedProjects([onett, site]);
    deployments = { data: [healthy], isPending: false, isError: false, error: null };
    renderPage();

    const siteRow = screen.getByRole('article', { name: 'site' });
    expect(within(siteRow).getByText('paused')).toBeTruthy();
    expect(within(siteRow).getByRole('button', { name: 'Resume' })).toBeTruthy();
  });

  it('shows the last deploy, "None recorded" with no deployment, and "No deployer" with no deployer', () => {
    loadedProjects([onett, site, api]);
    deployments = { data: [healthy], isPending: false, isError: false, error: null };
    renderPage();

    expect(within(screen.getByRole('article', { name: 'onett' })).getByText(/healthy/i)).toBeTruthy();
    expect(within(screen.getByRole('article', { name: 'api' })).getByText('None recorded')).toBeTruthy();
    expect(within(screen.getByRole('article', { name: 'site' })).getByText('No deployer')).toBeTruthy();
  });

  it('says there are no projects and offers Add project to an owner', () => {
    loadedProjects([]);
    deployments = { data: [], isPending: false, isError: false, error: null };
    renderPage();

    const empty = screen.getByText(/No projects yet\./);
    expect(within(empty).getByRole('button', { name: 'Add the first one' })).toBeTruthy();
  });

  it('says there are no projects without an Add project button for a non-owner', () => {
    perm.administer = false;
    loadedProjects([]);
    deployments = { data: [], isPending: false, isError: false, error: null };
    renderPage();

    const empty = screen.getByText(/No projects yet\./);
    expect(within(empty).queryByRole('button')).toBeNull();
    expect(empty.textContent).toContain('An owner can add one.');
  });

  it('announces loading while the projects are pending', () => {
    projects = { data: undefined, isPending: true, isSuccess: false, isError: false, error: null, dataUpdatedAt: 0 };
    deployments = { data: undefined, isPending: true, isError: false, error: null };
    renderPage();

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Loading projects…');
  });
});
