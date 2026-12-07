import { describe, expect, it } from 'vitest';
import { latestContextFraction } from './composerSettings';

describe('latestContextFraction with a run that has not reported its window', () => {
  it('borrows the window an earlier run of the same model reported', () => {
    const done = { context_tokens: 118_000, context_window: 475_000, model: 'gpt-6.2-sol' };
    const live = { context_tokens: 190_000, model: 'gpt-6.2-sol' };
    // 190k of the reported 475k, not of the 400k guess or no ring at all.
    expect(latestContextFraction([done, live])).toBeCloseTo(0.4);
  });

  it('does not borrow across models', () => {
    const done = { context_tokens: 100_000, context_window: 1_000_000, model: 'opus[1m]' };
    const live = { context_tokens: 50_000, model: 'sonnet' };
    // sonnet has no fixed window in the name table, so the ring keeps the previous run's fill.
    expect(latestContextFraction([done, live])).toBeCloseTo(0.1);
  });

  it("keeps a run's own reported window", () => {
    const a = { context_tokens: 100_000, context_window: 200_000, model: 'm' };
    const b = { context_tokens: 100_000, context_window: 400_000, model: 'm' };
    expect(latestContextFraction([b, a])).toBeCloseTo(0.5);
  });
});
