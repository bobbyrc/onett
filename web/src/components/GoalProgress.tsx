import { cx } from '../lib/format';
import { progressSentence, type GoalProgress } from '../lib/goals';
import '../pages/Goals.css';

const SEGMENTS = [
  ['done', 'ok'], ['moving', 'info'], ['waiting', 'accent'], ['stopped', 'danger'], ['queued', 'muted'],
] as const;

/** How far a goal is: one bar split by what its tasks are doing, and the same in words. */
export function GoalProgressBar({ progress, large = false }: { progress: GoalProgress; large?: boolean }) {
  const sentence = progressSentence(progress);
  return (
    <div className={cx('goal-progress', large && 'goal-progress--lg')}>
      <div className="goal-bar" aria-hidden="true">
        {SEGMENTS.map(([key, tone]) =>
          progress[key] > 0 ? <span key={key} className={`goal-seg tone-${tone}`} style={{ flexGrow: progress[key] }} /> : null,
        )}
      </div>
      <span className="goal-progress-text">{sentence}</span>
    </div>
  );
}
