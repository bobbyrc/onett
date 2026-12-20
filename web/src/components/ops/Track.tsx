// The journey track: a release's stages left to right, each node in its tone, with a belt between.
import { cx } from '../../lib/format';
import type { Tone } from '../../lib/status';
import { Mark } from './Mark';
import './ops.css';

export type TrackState = 'done' | 'now' | 'stopped' | 'todo';

export interface TrackStep {
  label: string;
  state: TrackState;
  /** the stretch from this step to the next; leave out on the last step */
  belt?: 'done' | 'moving' | 'todo';
}

const TONE: Record<TrackState, Tone> = { done: 'ok', now: 'info', stopped: 'danger', todo: 'muted' };
const WORD: Record<TrackState, string> = { done: 'done', now: 'in progress', stopped: 'stopped here', todo: 'not reached' };

export function Track({ steps, small, label }: { steps: TrackStep[]; small?: boolean; label: string }) {
  return (
    <ol className={cx('ops-track', small && 'ops-track-sm')} aria-label={label}>
      {steps.map((s) => (
        <li key={s.label} className="ops-track-step" data-state={s.state}>
          {s.belt ? (
            <span className="ops-track-belt" data-belt={s.belt} aria-hidden="true">
              <i />
            </span>
          ) : null}
          <span className="ops-track-node">
            <Mark tone={TONE[s.state]} live={s.state === 'now'} />
          </span>
          <span className="ops-track-label">
            {s.label}
            <span className="sr-only">: {WORD[s.state]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
