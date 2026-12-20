// The shape of a tone outside a pill: a track node or a verdict's lead mark. Always beside words.
import type { Tone } from '../../lib/status';
import { cx } from '../../lib/format';
import './ops.css';

export function Mark({ tone, live }: { tone: Tone; live?: boolean }) {
  return <span className={cx('ops-mark', `tone-${tone}`, live && 'fx-live')} aria-hidden="true" />;
}
