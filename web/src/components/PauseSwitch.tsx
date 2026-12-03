import { useCan } from '../auth';
import { useControl, useTogglePause } from '../queries';
import { cx } from '../lib/format';
import { describePause } from '../lib/pause';
import { isUnreachable } from '../lib/verdict';
import { Button } from './Button';
import { ErrorLine } from './ErrorLine';

/**
 * Pause or resume the whole factory: the line's cord. While paused no new run starts and no new
 * work is picked up; release verification/rollback and production watching continue.
 */
export function PauseSwitch() {
  const control = useControl();
  const toggle = useTogglePause();
  const paused = control.data?.paused ?? false;
  // Viewers see the state but not the cord: the button is an operator action.
  const canOperate = useCan('operate');
  // No answer yet and onett is not answering: a grey lamp and a plain sentence, not a green
  // "Running" guess and the browser's raw "Failed to fetch".
  const down = control.isError && !control.data && isUnreachable(control.error);

  return (
    <div className={cx('pause-switch', paused && 'is-paused')}>
      <span className="pause-state">
        <span className={cx('lamp', !control.data ? 'lamp-off' : paused ? 'lamp-stop' : 'lamp-run')} aria-hidden="true" />
        {control.data ? (paused ? 'Paused' : 'Running') : down ? 'Cannot reach onett' : '—'}
      </span>
      {canOperate ? (
        <Button variant="secondary" className="pause-button" disabled={!control.data || toggle.isPending} onClick={() => toggle.mutate(!paused)}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
      ) : null}
      {paused ? <span className="pause-note">{control.data?.pause ? describePause(control.data.pause) : 'No new runs start.'}</span> : null}
      <ErrorLine error={toggle.error ?? (down ? null : control.error)} />
    </div>
  );
}
