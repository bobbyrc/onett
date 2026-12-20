import { useLiveStatus } from '../events';
import { useControl } from '../queries';

/**
 * The line's state, one item in the top bar: a beating green dot and "Line running", two amber
 * bars and "Line paused", or a grey ring and "Offline" while the live stream is down or onett
 * does not answer. It is a status region, so a screen reader hears each change.
 */
export function LiveIndicator() {
  const live = useLiveStatus() === 'live';
  const control = useControl();
  const paused = control.data?.paused ?? false;
  const state = !live || !control.data ? 'off' : paused ? 'paused' : 'run';
  return (
    <div className={`live line-state ${live ? 'live-on' : 'live-off'}`} data-state={state} role="status">
      <span className="beat" aria-hidden="true" />
      {/* Unknown is not "running": until onett has answered, a ring and a dash. */}
      {!live ? 'Offline, reconnecting…' : !control.data ? (control.isError ? 'Offline' : '—') : paused ? 'Line paused' : 'Line running'}
    </div>
  );
}
