// The one sentence that answers "is this all right?" at the top of an Operations page.
import type { ReactNode } from 'react';
import type { Tone } from '../../lib/status';
import { cx } from '../../lib/format';
import { Mark } from './Mark';
import './ops.css';

export function Verdict({ tone, live, main, rest }: { tone: Tone; live?: boolean; main: ReactNode; rest?: ReactNode }) {
  return (
    <p className={cx('ops-verdict', `tone-${tone}`)}>
      <Mark tone={tone} live={live} />
      <span className="ops-verdict-main">{main}</span>
      {rest ? <span className="ops-verdict-rest">{rest}</span> : null}
    </p>
  );
}
