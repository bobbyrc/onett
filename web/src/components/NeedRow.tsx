// One row of the queue on the Inbox: what needs the owner, in a line and a half. A click opens the
// decision beside the queue (the page keeps which one is open in the URL).
import { Link } from 'react-router-dom';
import { cx } from '../lib/format';
import { needWords } from '../lib/needWords';
import type { Need } from '../lib/needs';
import { needAnchor } from '../lib/verdict';
import type { Task } from '../types';
import { Shape } from './Shape';

export function NeedRow({
  need,
  task,
  now,
  selected,
  leaving,
  entering = false,
  to,
  onOpen,
}: {
  need: Need;
  task: Task | undefined;
  now: number;
  selected: boolean;
  leaving: boolean;
  /** The row arrived after the first load: it fades in, and a problem also draws the eye. */
  entering?: boolean;
  to: string;
  onOpen: () => void;
}) {
  const w = needWords(need, task, now);
  return (
    <li className={cx('q-item', entering && 'fx-enter', leaving && 'fx-leave')} data-flip={need.key} id={needAnchor(need.key)}>
      <Link
        className={cx('q-row', `tone-${w.tone}`, entering && need.kind === 'problem' && 'fx-attention')}
        to={to}
        title={w.age || undefined}
        aria-current={selected ? 'true' : undefined}
        onClick={onOpen}
      >
        <Shape tone={w.tone} />
        <span className="q-kind">{w.kind}</span>
        <span className="q-title">{w.title}</span>
        {w.meta.length > 0 ? <span className="q-meta">{w.meta.join(' · ')}</span> : null}
      </Link>
    </li>
  );
}
