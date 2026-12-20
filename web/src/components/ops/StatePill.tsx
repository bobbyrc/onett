// A status pill for the Operations tables: a tone-coloured dot beside the state's word.
import type { ReactNode } from 'react';
import type { Tone } from '../../lib/status';
import { cx } from '../../lib/format';
import './ops.css';

export function StatePill({ tone, live, attention, children }: { tone: Tone; live?: boolean; attention?: boolean; children: ReactNode }) {
  return (
    <span className={cx('pill', `tone-${tone}`, attention && 'fx-attention')}>
      <span className={cx('dot', live && 'pulse')} aria-hidden="true" />
      {children}
    </span>
  );
}
