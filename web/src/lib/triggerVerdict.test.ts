// The Triggers page's verdict sentence: each rule in turn, singular and plural.
import { describe, expect, it } from 'vitest';
import type { Trigger } from '../types';
import { triggerVerdict } from './triggerVerdict';

const now = Date.parse('2026-11-12T12:00:00Z');

function trigger(over: Partial<Trigger> & { id: string }): Trigger {
  return {
    name: `Trigger ${over.id}`,
    kind: 'schedule',
    project: 'onett',
    prompt: 'Do the thing.',
    enabled: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...over,
  };
}

const failed = (id: string) =>
  trigger({ id, last_firing: { id: `f-${id}`, trigger_id: id, at: '2026-11-12T11:00:00Z', cause: 'schedule', outcome: 'failed' } });

describe('triggerVerdict', () => {
  it('is null with no triggers', () => {
    expect(triggerVerdict([], now)).toBeNull();
  });

  it('is danger when one trigger last failed, and says how many are on and off', () => {
    const v = triggerVerdict([failed('a'), trigger({ id: 'b', enabled: false })], now);
    expect(v).toEqual({ tone: 'danger', main: '1 trigger’s last firing failed', rest: '1 on · 1 off' });
  });

  it('is danger and plural when several last failed', () => {
    const v = triggerVerdict([failed('a'), failed('b')], now);
    expect(v?.main).toBe('2 triggers’ last firing failed');
  });

  it('is info and names the earliest enabled schedule still to come', () => {
    const later = trigger({ id: 'late', name: 'Late sweep', next_run_at: '2026-11-13T12:00:00Z' });
    const sooner = trigger({ id: 'soon', name: 'Morning issue sweep', next_run_at: '2026-11-12T17:00:00Z' });
    const past = trigger({ id: 'past', name: 'Old', next_run_at: '2026-11-12T11:00:00Z' });
    const off = trigger({ id: 'off', name: 'Off one', enabled: false, next_run_at: '2026-11-12T13:00:00Z' });
    const v = triggerVerdict([later, sooner, past, off], now);
    expect(v).toEqual({ tone: 'info', main: 'Next: Morning issue sweep in 5h 00m', rest: '3 on · 1 off' });
  });

  it('ignores issue triggers when looking for the next firing', () => {
    const issue = trigger({ id: 'i', kind: 'github_issue', next_run_at: '2026-11-12T13:00:00Z' });
    const v = triggerVerdict([issue], now);
    expect(v).toEqual({ tone: 'ok', main: '1 trigger is on', rest: 'waiting for the next issue · 0 off' });
  });

  it('does not say a schedule with no time reported waits for an issue', () => {
    const v = triggerVerdict([trigger({ id: 's', kind: 'schedule', next_run_at: undefined })], now);
    expect(v).toEqual({ tone: 'ok', main: '1 trigger is on', rest: '0 off' });
  });

  it('is ok and plural when triggers are on with nothing scheduled', () => {
    const v = triggerVerdict([trigger({ id: 'a', kind: 'github_issue' }), trigger({ id: 'b', kind: 'github_issue' })], now);
    expect(v).toEqual({ tone: 'ok', main: '2 triggers are on', rest: 'waiting for the next issue · 0 off' });
  });

  it('is muted when every trigger is off', () => {
    const v = triggerVerdict([trigger({ id: 'a', enabled: false })], now);
    expect(v).toEqual({ tone: 'muted', main: 'Every trigger is off' });
  });
});
