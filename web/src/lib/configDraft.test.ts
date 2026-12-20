// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { ConfigChange } from '../types';
import {
  clearDrafts,
  hasStaleDraft,
  hasStaleYamlDraft,
  loadDraft,
  loadYamlDraft,
  storeDraft,
  storeYamlDraft,
} from './configDraft';

const change: ConfigChange = { op: 'set', path: ['limits', 'max_concurrent_runs'], value: 5 };

describe('config drafts', () => {
  beforeEach(() => sessionStorage.clear());

  it('round-trips the visual draft', () => {
    storeDraft('ann', 'v1', [change]);
    expect(loadDraft('ann', 'v1')).toEqual([change]);
  });

  it('gives another user nothing', () => {
    storeDraft('ann', 'v1', [change]);
    expect(loadDraft('bob', 'v1')).toEqual([]);
  });

  it('removes the key for an empty list', () => {
    storeDraft('ann', 'v1', [change]);
    storeDraft('ann', 'v1', []);
    expect(sessionStorage.getItem('onett.config.draft')).toBeNull();
  });

  it('treats broken JSON as no draft', () => {
    sessionStorage.setItem('onett.config.draft', '{nope');
    expect(loadDraft('ann', 'v1')).toEqual([]);
    sessionStorage.setItem('onett.config.draft', JSON.stringify({ user: 'ann', version: 'v1', changes: 'x' }));
    expect(loadDraft('ann', 'v1')).toEqual([]);
  });

  it('returns the visual draft only for the same version', () => {
    storeDraft('ann', 'v1', [change]);
    expect(loadDraft('ann', 'v2')).toEqual([]);
    expect(hasStaleDraft('ann', 'v1')).toBe(false);
    expect(hasStaleDraft('ann', 'v2')).toBe(true);
    expect(hasStaleDraft('bob', 'v2')).toBe(false);
  });

  it('returns the YAML draft only for the same version', () => {
    storeYamlDraft('ann', 'v1', 'a: 1');
    expect(loadYamlDraft('ann', 'v1')).toBe('a: 1');
    expect(loadYamlDraft('ann', 'v2')).toBeNull();
    expect(loadYamlDraft('bob', 'v1')).toBeNull();
    storeYamlDraft('ann', 'v1', null);
    expect(loadYamlDraft('ann', 'v1')).toBeNull();
  });

  it('knows a YAML draft is stale', () => {
    expect(hasStaleYamlDraft('ann', 'v1')).toBe(false);
    storeYamlDraft('ann', 'v1', 'a: 1');
    expect(hasStaleYamlDraft('ann', 'v1')).toBe(false);
    expect(hasStaleYamlDraft('ann', 'v2')).toBe(true);
    expect(hasStaleYamlDraft('bob', 'v2')).toBe(false);
  });

  it('clearDrafts removes both', () => {
    storeDraft('ann', 'v1', [change]);
    storeYamlDraft('ann', 'v1', 'a: 1');
    clearDrafts();
    expect(loadDraft('ann', 'v1')).toEqual([]);
    expect(loadYamlDraft('ann', 'v1')).toBeNull();
  });
});
