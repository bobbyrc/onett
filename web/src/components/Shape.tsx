// The mark that goes with a state's tone, so colour is never the only cue. Moving is a dot,
// passed is a tick, waiting for you is a triangle, stopped is a square, idle is a ring.
import type { Tone } from '../lib/status';
import { cx } from '../lib/format';
import './Shape.css';

const SHAPE: Record<Tone, 'dot' | 'tick' | 'tri' | 'sq' | 'ring'> = {
  info: 'dot',
  review: 'dot',
  ok: 'tick',
  accent: 'tri',
  warn: 'tri',
  danger: 'sq',
  muted: 'ring',
};

/** A small mark for a state. It is decorative: the words beside it say the state. `spin`: an agent or a check is working right now. */
export function Shape({ tone, live = false, spin = false, className }: { tone: Tone; live?: boolean; spin?: boolean; className?: string }) {
  return (
    <span
      className={cx('ib-shape', `tone-${tone}`, live && 'fx-live', spin && 'is-spin', className)}
      data-shape={SHAPE[tone]}
      aria-hidden="true"
    />
  );
}
