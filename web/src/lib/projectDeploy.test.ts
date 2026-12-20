import { describe, expect, it } from 'vitest';
import { lastDeploys } from './projects';
import type { Deployment } from '../types';

const deployment = (extra: Partial<Deployment>): Deployment => ({
  id: 'd',
  project: 'onett',
  ref: 'abc123',
  provider_id: 'local',
  state: 'healthy',
  started_at: '2026-10-27T12:00:00Z',
  updated_at: '2026-10-27T12:05:00Z',
  ...extra,
});

describe('lastDeploys', () => {
  it('keeps the newest deployment of each project, whatever the order given', () => {
    const older = deployment({ id: 'old', started_at: '2026-10-27T10:00:00Z' });
    const newer = deployment({ id: 'new', started_at: '2026-10-27T11:00:00Z' });
    const other = deployment({ id: 'other', project: 'site', started_at: '2026-10-27T09:00:00Z' });

    for (const list of [
      [older, newer, other],
      [newer, older, other],
    ]) {
      const last = lastDeploys(list);
      expect(last.get('onett')?.id).toBe('new');
      expect(last.get('site')?.id).toBe('other');
    }
  });

  it('lets a deployment with a readable start time beat one without', () => {
    const unreadable = deployment({ id: 'bad', started_at: 'not a time' });
    const readable = deployment({ id: 'ok', started_at: '2026-10-27T10:00:00Z' });

    expect(lastDeploys([unreadable, readable]).get('onett')?.id).toBe('ok');
    expect(lastDeploys([readable, unreadable]).get('onett')?.id).toBe('ok');
  });

  it('gives an empty map for no deployments', () => {
    expect(lastDeploys([]).size).toBe(0);
  });
});
