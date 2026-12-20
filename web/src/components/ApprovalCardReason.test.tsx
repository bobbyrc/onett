// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Approval } from '../types';
import { ApprovalCard } from './ApprovalCard';

let taskData: { task: { risk?: string; summary?: string }; children: [] } | undefined;

vi.mock('../auth', () => ({ useCan: () => true }));
vi.mock('../queries', () => ({
  useDecideApproval: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useTask: () => ({ data: taskData, isSuccess: taskData !== undefined }),
  useTaskChange: () => ({ data: undefined, isError: false }),
}));

afterEach(cleanup);

const approval = {
  id: 'a1',
  task_id: 't1',
  project: 'onett',
  kind: 'merge',
  title: 'Merge: Do a thing (#1)',
  reason: 'Risk **medium**: touches things\n\nhttps://github.com/x/y/pull/1',
  status: 'pending',
  head_sha: '9f3c1a7e5b2d4086a1c7e93bd05f6a284c7d1e0b',
  created_at: '2026-01-01T00:00:00Z',
} as Approval;

const text = () => document.body.textContent ?? '';

describe('ApprovalCard reason', () => {
  it('hides the merge reason once the task and its risk are loaded, and puts What changed before the note field', () => {
    taskData = { task: { risk: 'medium', summary: 'Adds a thing.' }, children: [] };
    render(
      <MemoryRouter>
        <ApprovalCard approval={approval} />
      </MemoryRouter>,
    );
    expect(text()).not.toContain('touches things');
    const body = document.body.innerHTML;
    expect(body.indexOf('What changed')).toBeGreaterThan(-1);
    expect(body.indexOf('What changed')).toBeLessThan(body.indexOf('Note (optional)'));
  });

  it('keeps the reason when the task did not load', () => {
    taskData = undefined;
    render(
      <MemoryRouter>
        <ApprovalCard approval={approval} />
      </MemoryRouter>,
    );
    expect(text()).toContain('touches things');
  });

  it('keeps the reason when the task has no risk, and for other kinds', () => {
    taskData = { task: {}, children: [] };
    render(
      <MemoryRouter>
        <ApprovalCard approval={approval} />
      </MemoryRouter>,
    );
    expect(text()).toContain('touches things');
    expect(text()).toContain('No reviewer notes for the approved commit 9f3c1a7.');
    cleanup();
    taskData = { task: { risk: 'medium' }, children: [] };
    render(
      <MemoryRouter>
        <ApprovalCard approval={{ ...approval, kind: 'deploy' }} />
      </MemoryRouter>,
    );
    expect(text()).toContain('touches things');
  });
});
