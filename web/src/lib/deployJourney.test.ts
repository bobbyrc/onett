// Tests for the Deploys page's pure helpers: stages, words, duration and the verdict sentence.
import { describe, expect, it } from 'vitest';
import type { Deployment } from '../types';
import { deployJourney, deployVerdict, flightWords, inFlight, tookWords } from './deployJourney';

const row = (overrides: Partial<Deployment>): Deployment => ({
  id: 'dep', project: 'onett', ref: '1234567890abcdef', provider_id: 'local', state: 'healthy',
  started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:01:05Z', ...overrides,
});

const belts = (d: Partial<Deployment>) => deployJourney(row(d)).map((s) => [s.label, s.state, s.belt]);

describe('inFlight', () => {
  it('is true only for the three states still on their way', () => {
    expect(inFlight('pending')).toBe(true);
    expect(inFlight('deploying')).toBe(true);
    expect(inFlight('verifying')).toBe(true);
    expect(inFlight('healthy')).toBe(false);
    expect(inFlight('failed')).toBe(false);
    expect(inFlight('rolled_back')).toBe(false);
  });
});

describe('deployJourney', () => {
  it('pending: nothing reached yet', () => {
    expect(belts({ state: 'pending' })).toEqual([['Deploy', 'todo', 'todo'], ['Health check', 'todo', 'todo'], ['Live', 'todo', undefined]]);
  });

  it('deploying: the deploy is moving', () => {
    expect(belts({ state: 'deploying' })).toEqual([['Deploy', 'now', 'moving'], ['Health check', 'todo', 'todo'], ['Live', 'todo', undefined]]);
  });

  it('verifying: the health check is running', () => {
    expect(belts({ state: 'verifying', verifying_since: '2026-12-01T00:00:30Z' })).toEqual([
      ['Deploy', 'done', 'done'], ['Health check', 'now', 'moving'], ['Live', 'todo', undefined],
    ]);
  });

  it('healthy: all three done', () => {
    expect(belts({ state: 'healthy' })).toEqual([['Deploy', 'done', 'done'], ['Health check', 'done', 'done'], ['Live', 'done', undefined]]);
  });

  it('rolled_back: stopped at the health check', () => {
    expect(belts({ state: 'rolled_back' })).toEqual([['Deploy', 'done', 'done'], ['Health check', 'stopped', 'todo'], ['Live', 'todo', undefined]]);
  });

  it('failed after the health check started: stopped at the health check', () => {
    expect(belts({ state: 'failed', verifying_since: '2026-12-01T00:00:30Z' })).toEqual([
      ['Deploy', 'done', 'done'], ['Health check', 'stopped', 'todo'], ['Live', 'todo', undefined],
    ]);
  });

  it('failed with no health check start: stopped at the deploy', () => {
    expect(belts({ state: 'failed' })).toEqual([['Deploy', 'stopped', 'todo'], ['Health check', 'todo', 'todo'], ['Live', 'todo', undefined]]);
  });

  it('treats an unparseable verifying_since (Go zero time) as no health check start', () => {
    expect(belts({ state: 'failed', verifying_since: '0001-01-01T00:00:00Z' })[0]).toEqual(['Deploy', 'stopped', 'todo']);
  });
});

describe('flightWords', () => {
  const now = Date.parse('2026-12-01T00:02:00Z');

  it('pending waits to start', () => {
    expect(flightWords(row({ state: 'pending' }), now)).toBe('Waiting to start');
  });

  it('deploying says when it started', () => {
    expect(flightWords(row({ state: 'deploying', started_at: '2026-12-01T00:01:00Z' }), now)).toBe('Started 1m ago');
    expect(flightWords(row({ state: 'deploying', started_at: 'not a time' }), now)).toBe('Started');
  });

  it('verifying says how long the health check has run', () => {
    expect(flightWords(row({ state: 'verifying', verifying_since: '2026-12-01T00:01:30Z' }), now)).toBe('Health check running for 30s');
    expect(flightWords(row({ state: 'verifying' }), now)).toBe('Health check running');
  });

  it('never says "deploying"', () => {
    for (const state of ['pending', 'deploying', 'verifying'] as const) {
      expect(flightWords(row({ state, verifying_since: '2026-12-01T00:01:30Z' }), now).toLowerCase()).not.toContain('deploying');
    }
  });
});

describe('tookWords', () => {
  it('is the time from start to last update', () => {
    expect(tookWords(row({}))).toBe('1m 05s');
  });

  it('is a dash when either time does not parse or the result is negative', () => {
    expect(tookWords(row({ started_at: 'nope' }))).toBe('—');
    expect(tookWords(row({ updated_at: '0001-01-01T00:00:00Z' }))).toBe('—');
    expect(tookWords(row({ updated_at: '2026-11-01T00:00:00Z' }))).toBe('—');
  });
});

describe('deployVerdict', () => {
  it('says one release is in flight, with its project and short ref', () => {
    expect(deployVerdict([row({ state: 'deploying' })], false)).toEqual({ tone: 'info', live: true, main: '1 release in flight', rest: 'onett · 1234567' });
  });

  it('puts a project whose last release failed before another release in flight', () => {
    const v = deployVerdict([row({ id: 'a', project: 'alpha', state: 'deploying' }), row({ id: 'b', project: 'beta', state: 'failed' })], false);
    expect(v).toEqual({ tone: 'danger', live: false, main: 'beta: the last release failed', rest: '1 release in flight' });
  });

  it('counts several releases in flight', () => {
    const v = deployVerdict([row({ id: 'a', state: 'deploying' }), row({ id: 'b', state: 'pending' }), row({ id: 'c', state: 'healthy' })], false);
    expect(v).toEqual({ tone: 'info', live: true, main: '2 releases in flight', rest: undefined });
  });

  it('says one project’s last release was rolled back', () => {
    const v = deployVerdict([row({ state: 'rolled_back' })], false);
    expect(v).toEqual({ tone: 'danger', live: false, main: 'onett: the last release was rolled back' });
  });

  it('says one project’s last release failed', () => {
    expect(deployVerdict([row({ state: 'failed' })], false).main).toBe('onett: the last release failed');
  });

  it('names the projects whose last release did not go live', () => {
    const v = deployVerdict([
      row({ id: 'a', project: 'alpha', state: 'failed', started_at: '2026-12-02T00:00:00Z' }),
      row({ id: 'b', project: 'beta', state: 'rolled_back', started_at: '2026-12-02T00:00:00Z' }),
      row({ id: 'c', project: 'gamma', state: 'healthy' }),
    ], false);
    expect(v).toEqual({ tone: 'danger', live: false, main: '2 projects’ last release did not go live', rest: 'alpha, beta' });
  });

  it('is healthy for one project and for several', () => {
    expect(deployVerdict([row({})], false)).toEqual({ tone: 'ok', live: false, main: 'onett: the last release is healthy' });
    const v = deployVerdict([row({ id: 'a', project: 'alpha' }), row({ id: 'b', project: 'beta' })], false);
    expect(v).toEqual({ tone: 'ok', live: false, main: 'The last release of all 2 projects is healthy' });
  });

  it('adds the scope when the list is capped', () => {
    expect(deployVerdict([row({})], true).rest).toBe('from the newest 200 releases');
    expect(deployVerdict([row({ state: 'deploying' })], true).rest).toBe('onett · 1234567 · from the newest 200 releases');
  });
});
