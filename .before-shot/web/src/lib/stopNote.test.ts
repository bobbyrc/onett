import { describe, expect, it } from 'vitest';
import { clockTime, stopCause, stopSentence } from './stopNote';

describe('stopCause', () => {
  it('reads a rate limit from the error or from the hold', () => {
    expect(stopCause('cancelled', 'rate limited: try later')).toBe('rate_limited');
    expect(stopCause('failed', undefined, '2026-01-01T01:00:00Z')).toBe('rate_limited');
  });
  it('maps the other failures and ignores the rest', () => {
    expect(stopCause('failed')).toBe('failed');
    expect(stopCause('stalled')).toBe('stalled');
    expect(stopCause('timed_out')).toBe('timed_out');
    expect(stopCause('denied')).toBe('denied');
    expect(stopCause('cancelled')).toBeUndefined();
    expect(stopCause('interrupted')).toBeUndefined();
    expect(stopCause('succeeded')).toBeUndefined();
    expect(stopCause('running')).toBeUndefined();
    expect(stopCause(undefined)).toBe('failed');
  });
});

describe('stopSentence', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const until = '2026-01-01T00:37:00Z';
  it('says when onett can start a new turn', () => {
    const t = clockTime(new Date(until));
    expect(stopSentence('rate_limited', { agent: 'orchestrator', harness: 'claude', holdUntil: until, now })).toBe(
      `claude hit its rate limit. onett can start a new turn at ${t} (in 37m).`,
    );
  });
  it('falls back when the reset time is unknown or passed', () => {
    expect(stopSentence('rate_limited', { agent: 'orchestrator', harness: 'claude', now })).toBe('claude hit its rate limit. Try again later.');
    expect(stopSentence('rate_limited', { agent: 'orchestrator', harness: 'claude', holdUntil: until, now: now + 3600_000 })).toBe(
      'claude hit its rate limit. onett can start a new turn now.',
    );
  });
  it('names the agent for failures', () => {
    expect(stopSentence('failed', { agent: 'senior engineer', now })).toBe('The senior engineer stopped with an error.');
    expect(stopSentence('stalled', { agent: 'orchestrator', now })).toBe('The orchestrator stopped answering, so onett ended the turn.');
    expect(stopSentence('timed_out', { agent: 'orchestrator', now })).toBe('The turn ran past its time limit, so onett ended it.');
    expect(stopSentence('denied', { agent: 'orchestrator', now })).toBe('A tool call was denied, so the turn stopped.');
  });
});
