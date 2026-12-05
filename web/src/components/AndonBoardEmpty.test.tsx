// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AndonBoard } from './AndonBoard';

const loaded = { data: [], isSuccess: true, isPending: false, isError: false, error: null };
const role = vi.hoisted(() => ({ owner: true }));

vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  useCan: () => role.owner,
}));

vi.mock('../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries')>()),
  useProjects: () => loaded,
  useDeployments: () => loaded,
  useControl: () => ({ data: undefined }),
  useStats: () => ({ data: undefined }),
}));

afterEach(cleanup);

describe('AndonBoard empty state', () => {
  it('explains where activity will appear without duplicating the checklist action', () => {
    role.owner = true;
    render(
      <MemoryRouter>
        <AndonBoard />
      </MemoryRouter>,
    );
    expect(screen.getByText('Project activity appears here after you add a project.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add a project' })).toBeNull();
    expect(document.body.textContent).not.toContain('onett project add');
  });

  it('keeps the project action in the empty board when the checklist is dismissed', () => {
    role.owner = true;
    render(
      <MemoryRouter>
        <AndonBoard showProjectAction />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Add a project' }).getAttribute('href')).toBe('/projects?add=1');
  });

  it('tells someone who is not an owner that an owner can add one', () => {
    role.owner = false;
    render(
      <MemoryRouter>
        <AndonBoard />
      </MemoryRouter>,
    );
    expect(screen.getByText('Project activity appears here after an owner adds a project.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add a project' })).toBeNull();
  });
});
