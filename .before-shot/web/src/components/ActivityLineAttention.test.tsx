// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import type { Run } from '../types';
import { ActivityLine, attentionFor, finishedKind } from './ActivityLine';

afterEach(cleanup);

const run = {
  id: 'r1',
  status: 'succeeded',
  started_at: '2026-01-01T12:00:00Z',
  ended_at: '2026-01-01T12:01:40Z',
  last_output_at: '2026-01-01T12:01:40Z',
} as Run;

const view = (props: Partial<React.ComponentProps<typeof ActivityLine>>) => (
  <MemoryRouter>
    <ActivityLine run={run} working={false} label="Implementer" {...props} />
  </MemoryRouter>
);

describe('ActivityLine attention', () => {
  it('says Waiting for your approval, without a timer, instead of the finished-run line', () => {
    render(view({ attention: 'waiting' }));
    const line = screen.getByRole('status');
    expect(line.textContent).toBe('Waiting for your approval');
    expect(line.className).toContain('activity-waiting');
  });

  it('says Blocked', () => {
    render(view({ attention: 'blocked' }));
    expect(screen.getByRole('status').textContent).toBe('Blocked');
  });

  it('links Review to the task', () => {
    render(view({ attention: 'waiting', task: { id: 't1' } }));
    expect(screen.getByRole('status').textContent).toBe('Waiting for your approval · Review');
    expect(screen.getByRole('link', { name: 'Review' }).getAttribute('href')).toBe('/tasks/t1');
  });

  it('quotes the first line of the block reason, with the full text in the title, and links Open task', () => {
    render(view({ attention: 'blocked', task: { id: 't1', blocked_reason: 'Needs a token\nsecond line' } }));
    expect(screen.getByRole('status').textContent).toBe('Blocked: Needs a token · Open task');
    expect(screen.getByText('Blocked: Needs a token').getAttribute('title')).toBe('Needs a token\nsecond line');
    expect(screen.getByRole('link', { name: 'Open task' }).getAttribute('href')).toBe('/tasks/t1');
  });

  it('shows even when the thread has no run yet', () => {
    render(view({ run: undefined, attention: 'waiting' }));
    expect(screen.getByRole('status').textContent).toBe('Waiting for your approval');
  });

  it('yields to Working while a turn runs', () => {
    render(view({ working: true, attention: 'blocked' }));
    expect(screen.getByRole('status').textContent).toContain('Working');
  });

  it('maps task statuses', () => {
    expect(attentionFor('awaiting_approval')).toBe('waiting');
    expect(attentionFor('blocked')).toBe('blocked');
    expect(attentionFor('running')).toBeUndefined();
  });
});

describe('ActivityLine rate limit', () => {
  it('finishedKind says limited for a rate-limited cancel only', () => {
    expect(finishedKind('cancelled', 'rate limited: claude held')).toBe('limited');
    expect(finishedKind('cancelled', 'stopped by owner')).toBe('stopped');
    expect(finishedKind('cancelled')).toBe('stopped');
    expect(finishedKind('failed', 'rate limited: x')).toBe('failed');
  });

  it('reads Rate limited after, with a lamp', () => {
    const limited = { ...run, status: 'cancelled', error: 'rate limited: held' } as Run;
    const { container } = render(view({ run: limited }));
    expect(screen.getByRole('status').textContent).toContain('Rate limited after');
    expect(container.querySelector('.activity-limited .activity-lamp')).not.toBeNull();
  });
});
