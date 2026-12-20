// What just happened on the line, kept for a moment so the strip can move and speak: a caption at the
// stage where something happened, a count that bumps, a token that travels, a shipped task. A small
// store with no React in it; the strip feeds it the tokens after each render and reads it with
// useSyncExternalStore. A page load is not news: the first update only remembers.
import { captionFor, type LineToken, type StageKey } from './line';
import type { Tone } from './status';

export interface LineCaption {
  text: string;
  tone: Tone;
  /** Changes each time, so the animation restarts. */
  n: number;
}

export interface LineEventsState {
  /** Momentary: gone after SAY_MS. */
  captions: Partial<Record<StageKey, LineCaption>>;
  /** A stage's count changed: a nonce, gone after MOVE_MS. */
  bumps: Partial<Record<StageKey, number>>;
  /** Ids of tokens that changed stage, for MOVE_MS. */
  moving: ReadonlySet<string>;
  /** Tokens that just reached done, for SAY_MS. */
  shipped: ReadonlyMap<string, LineToken>;
  /** Goes up when 'Approved' is said: the gate opens. */
  opening: number;
  /** Goes up when a token reaches done. */
  burst: number;
}

export const MOVE_MS = 760;
export const SAY_MS = 2400;
// A task leaves the active list a moment before it shows in the done list, so a token that is
// missing from an update is kept this long.
const FORGET_MS = 60_000;

const empty = (): LineEventsState => ({ captions: {}, bumps: {}, moving: new Set(), shipped: new Map(), opening: 0, burst: 0 });

export class LineEvents {
  private state = empty();
  private known = new Map<string, { token: LineToken; seen: number }>();
  private first = true;
  private nonce = 0;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private listeners = new Set<() => void>();

  constructor(private now: () => number = Date.now) {}

  update(tokens: LineToken[]): void {
    const at = this.now();
    const present = new Set<string>();
    let draft: LineEventsState | null = null;
    const edit = (): LineEventsState => (draft ??= { ...this.state, captions: { ...this.state.captions }, bumps: { ...this.state.bumps }, moving: new Set(this.state.moving), shipped: new Map(this.state.shipped) });

    for (const next of tokens) {
      present.add(next.id);
      const prev = this.known.get(next.id)?.token;
      this.known.set(next.id, { token: next, seen: at });
      if (this.first) continue;
      if (prev && prev.stage === next.stage && prev.state === next.state) continue;

      const caption = captionFor(prev, next);
      if (caption) {
        const d = edit();
        d.captions[caption.stage] = { text: caption.text, tone: caption.tone, n: ++this.nonce };
        this.expire(`cap:${caption.stage}`, SAY_MS, (s) => delete s.captions[caption.stage]);
        if (caption.text === 'Approved') d.opening += 1;
      }
      if (!prev) {
        edit().bumps[next.stage] = ++this.nonce;
        this.expire(`bump:${next.stage}`, MOVE_MS, (s) => delete s.bumps[next.stage]);
      } else if (prev.stage !== next.stage) {
        const d = edit();
        (d.moving as Set<string>).add(next.id);
        this.expire(`mv:${next.id}`, MOVE_MS, (s) => (s.moving as Set<string>).delete(next.id));
        for (const stage of [prev.stage, next.stage]) {
          d.bumps[stage] = ++this.nonce;
          this.expire(`bump:${stage}`, MOVE_MS, (s) => delete s.bumps[stage]);
        }
      }
      if (prev && next.state === 'done' && prev.state !== 'done') {
        const d = edit();
        (d.shipped as Map<string, LineToken>).set(next.id, next);
        d.burst += 1;
        this.expire(`ship:${next.id}`, SAY_MS, (s) => (s.shipped as Map<string, LineToken>).delete(next.id));
      }
    }

    for (const [id, entry] of this.known) if (!present.has(id) && at - entry.seen > FORGET_MS) this.known.delete(id);
    this.first = false;
    if (draft) {
      this.state = draft;
      this.emit();
    }
  }

  // Remove one entry after `ms`; a newer entry under the same key cancels the older timer.
  private expire(key: string, ms: number, remove: (state: LineEventsState) => void): void {
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        const next = { ...this.state, captions: { ...this.state.captions }, bumps: { ...this.state.bumps }, moving: new Set(this.state.moving), shipped: new Map(this.state.shipped) };
        remove(next);
        this.state = next;
        this.emit();
      }, ms),
    );
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): LineEventsState => this.state;

  /** Clears every timer and forgets everything, so a store that is mounted again starts clean. */
  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.known.clear();
    this.first = true;
    this.state = empty();
  }
}
