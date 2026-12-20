import type { Tone } from '../lib/status';
import { cx } from '../lib/format';
import '../pages/work.css';

/** The shape of a tone outside a pill. It is always decorative: the caller puts the words beside it. */
export function StateMark({ tone, live = false, className }: { tone: Tone; live?: boolean; className?: string }) {
  return <span className={cx('state-mark', `tone-${tone}`, live && 'fx-live', className)} aria-hidden="true" />;
}
