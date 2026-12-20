// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectView } from '../types';
import { NewWork } from './NewWork';

let operate = true;
vi.mock('../auth', async (importOriginal) => ({ ...(await importOriginal<typeof import('../auth')>()), useCan: () => operate }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  operate = true;
});

const project = (name: string): ProjectView => ({
  name, repo: `owner/${name}`, path: `/tmp/${name}`, default_branch: 'main', policy: 'default',
  deploy: null, observe: [], paused: false, paused_by: '',
  counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
} as ProjectView);

const show = (projects: ProjectView[] | undefined) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        <NewWork projects={projects} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const type = (value: string) => fireEvent.change(screen.getByLabelText('What should onett do?'), { target: { value } });
const input = () => screen.getByLabelText('What should onett do?') as HTMLInputElement;

describe('NewWork', () => {
  it('renders nothing for someone who cannot operate', () => {
    operate = false;
    show([project('alpha')]);
    expect(document.querySelector('.nw')).toBeNull();
  });

  it('asks for text before sending anything', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    show([project('alpha')]);
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }));
    expect(screen.getByText('Type what you want first.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('points to adding a project when there is none', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    show([]);
    type('Fix it');
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }));
    expect(screen.getByText(/Add a project first/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add a project' }).getAttribute('href')).toBe('/projects?add=1');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(input().value).toBe('Fix it');
  });

  it('starts a task on the chosen project and empties the input', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(201, { id: 't1' }));
    vi.stubGlobal('fetch', fetchMock);
    show([project('alpha'), project('beta')]);
    type('Fix the flaky cache test');
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }));
    expect(await screen.findByText(/Queued on alpha\./)).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/v1/tasks');
    expect(JSON.parse(init.body)).toMatchObject({ project: 'alpha', kind: 'feature', title: 'Fix the flaky cache test' });
    expect(input().value).toBe('');
    expect(screen.getByRole('link', { name: 'Open task' }).getAttribute('href')).toBe('/tasks/t1');
  });

  it('starts a goal', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(201, { id: 'g1' }));
    vi.stubGlobal('fetch', fetchMock);
    show([project('alpha')]);
    fireEvent.click(screen.getByRole('button', { name: 'Goal' }));
    type('Get the test suite under five minutes');
    fireEvent.click(screen.getByRole('button', { name: 'Start goal' }));
    expect(await screen.findByText(/Goal started on alpha/)).toBeTruthy();
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/goals');
  });

  it('hides the project choice for an ask', () => {
    show([project('alpha')]);
    expect(screen.getByLabelText('Project')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(screen.queryByLabelText('Project')).toBeNull();
  });

  it('keeps the typed text when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(500, { error: 'boom' })));
    show([project('alpha')]);
    type('Fix it');
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(input().value).toBe('Fix it');
  });
});
