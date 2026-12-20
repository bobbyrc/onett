// How far through its interval something is: a thin bar filled to the given fraction (0 to 1).
import type { CSSProperties } from 'react';
import { cx } from '../../lib/format';
import type { Tone } from '../../lib/status';
import './ops.css';

export function Cadence({ fill, tone }: { fill: number; tone?: Tone }) {
  // Clamped so a bad number cannot draw a bar past its ends.
  const clamped = Math.min(1, Math.max(0, fill));
  return (
    <span className={cx('ops-cadence', tone && `tone-${tone}`)} aria-hidden="true">
      <i style={{ '--fill': clamped } as CSSProperties} />
    </span>
  );
}
