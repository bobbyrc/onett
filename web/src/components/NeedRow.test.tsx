// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Approval, Problem, Task } from '../types';
import type { Need } from '../lib/needs';
import { NeedRow } from './NeedRow';

const NOW = Date.parse('2026-11-05T12:00:00Z');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

function problemNeed(problem: Problem): Need {
  return { kind: 'problem', key: problem.key, project: problem.project, lamp: 'stop', since: problem.since, problem };
}

function renderRow(need: Need, props: Partial<Parameters<typeof NeedRow>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ul>
        <NeedRow need={need} task={undefined} now={NOW} selected={false} leaving={false} to="?need=x" onOpen={() => {}} {...props} />
      </ul>
    </MemoryRouter>,
  );
}

const text = (selector: string) => document.querySelector(selector)?.textContent;

afterEach(cleanup);

describe('NeedRow: blocked tasks', () => {
  const sevenBlocked: Problem = {
    kind: 'blocked_tasks',
    project: 'onett',
    key: 'k1',
    title: 'stuck on the build',
    detail: 'exit status 2: go vet failed',
    count: 7,
    since: at(30),
    last_at: at(5),
    told_at: at(10),
    tasks: [{ id: 't1', title: 'One', attempts: 3, max_attempts: 3 }],
  };

  it('words a group of blocked tasks by its count and cause, with the project and when you were told', () => {
    renderRow(problemNeed(sevenBlocked));
    expect(text('.q-kind')).toBe('7 tasks blocked');
    expect(text('.q-title')).toBe('Stuck on the build');
    expect(text('.q-meta')).toBe('onett');
    // The ages are the row's tooltip, not on its face.
    expect(document.querySelector('.q-row')?.getAttribute('title')).toMatch(/^since .+ · told you .+$/);
    expect(document.querySelector('.q-row')?.classList.contains('tone-danger')).toBe(true);
  });

  it('words one blocked task by its title and its attempts', () => {
    renderRow(problemNeed({ ...sevenBlocked, count: 1 }));
    expect(text('.q-kind')).toBe('A task is blocked');
    expect(text('.q-title')).toBe('One');
    expect(text('.q-meta')).toContain('attempt 3 of 3');
  });
});

describe('NeedRow: failing loops', () => {
  const loops = [
    { name: 'issue_intake', fails: 13, since: at(90) },
    { name: 'pr_shepherd', fails: 13, since: at(90) },
  ];
  const failing: Problem = { kind: 'failing_loops', project: 'onett', key: 'loops', title: '', detail: 'timeout', count: 2, since: at(90), loops };

  it('counts the loops and names them, and says you were told when you were', () => {
    renderRow(problemNeed({ ...failing, told_at: at(20) }));
    expect(text('.q-kind')).toBe('2 loops are failing');
    expect(text('.q-title')).toContain(', ');
    expect(document.querySelector('.q-row')?.getAttribute('title')).toContain('told you');
  });

  it('says not told yet when the owner has not been told', () => {
    renderRow(problemNeed(failing));
    expect(document.querySelector('.q-row')?.getAttribute('title')).toContain('not told yet');
  });
});

describe('NeedRow: blocked goal', () => {
  it('words a blocked goal with its title', () => {
    renderRow(problemNeed({ kind: 'blocked_goal', project: 'onett', key: 'g', title: 'Ship it', detail: '', count: 1, since: at(60), goal_id: 'g1' }));
    expect(text('.q-kind')).toBe('A goal is blocked');
    expect(text('.q-title')).toBe('Ship it');
  });
});

describe('NeedRow: approval', () => {
  const approval: Approval = {
    id: 'a1',
    task_id: 't9',
    project: 'onett',
    kind: 'merge',
    title: 'Merge the thing',
    reason: 'Needs   a\nlook',
    status: 'pending',
    created_at: at(15),
  };
  const need: Need = { kind: 'approval', key: 'approval:a1', project: 'onett', lamp: 'call', since: approval.created_at, approval };

  it('shows the risk and the pull request of the task, and when it was asked', () => {
    renderRow(need, { task: { id: 't9', title: 'x', risk: 'medium', pr_number: 297 } as Task });
    expect(text('.q-kind')).toBe('Approve this merge');
    expect(text('.q-title')).toBe('Merge the thing');
    expect(text('.q-meta')).toBe('onett · PR #297 · medium risk');
    expect(document.querySelector('.q-row')?.getAttribute('title')).toBe('asked 15m ago');
    expect(document.querySelector('.q-row')?.classList.contains('tone-accent')).toBe(true);
  });

  it('leaves the pull request and the risk out when the task is not loaded', () => {
    renderRow(need);
    expect(text('.q-meta')).toBe('onett');
  });
});

describe('NeedRow: the row itself', () => {
  const need = problemNeed({ kind: 'blocked_goal', project: 'onett', key: 'g', title: 'Ship it', detail: '', count: 1, since: at(60), goal_id: 'g1' });

  it('links to the decision it opens, marks the selected one and tells the page when it is chosen', () => {
    const onOpen = vi.fn();
    renderRow(need, { to: '?need=g', selected: true, onOpen });
    const link = document.querySelector('.q-row') as HTMLElement;
    expect(link.getAttribute('href')).toBe('/?need=g');
    expect(link.getAttribute('aria-current')).toBe('true');
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('has no aria-current when it is not selected', () => {
    renderRow(need);
    expect(document.querySelector('.q-row')?.hasAttribute('aria-current')).toBe(false);
  });

  it('keeps the anchor an old need link points at', () => {
    renderRow(need);
    expect(document.getElementById('need-g')).toBeTruthy();
  });

  it('fades out while leaving, and in (a problem also draws the eye) when it arrives later', () => {
    renderRow(need, { leaving: true, entering: true });
    expect(document.querySelector('.q-item')?.className).toContain('fx-leave');
    expect(document.querySelector('.q-item')?.className).toContain('fx-enter');
    expect(document.querySelector('.q-row')?.classList.contains('fx-attention')).toBe(true);
  });

  it('does not draw the eye to an approval that arrives later', () => {
    const approval: Approval = { id: 'a1', task_id: 't9', project: 'onett', kind: 'merge', title: 'M', reason: '', status: 'pending', created_at: at(1) };
    renderRow({ kind: 'approval', key: 'approval:a1', project: 'onett', lamp: 'call', since: approval.created_at, approval }, { entering: true });
    expect(document.querySelector('.q-row')?.classList.contains('fx-attention')).toBe(false);
  });
});
