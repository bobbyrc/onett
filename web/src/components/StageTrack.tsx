import { useState, type CSSProperties } from 'react';
import { cx } from '../lib/format';
import { journeyLabel, STAGE_COUNT, type Journey, type Stage, type StageState } from '../lib/taskJourney';
import type { Tone } from '../lib/status';
import { StateMark } from './StateMark';
import './StageTrack.css';

const WORD: Record<StageState, string> = {
  passed: 'passed',
  current: 'current',
  stopped: 'stopped',
  skipped: 'skipped',
  ahead: 'not reached',
};

/** The tone a stage's mark is drawn in. */
function markTone(stage: Stage, tone: Tone): Tone {
  if (stage.state === 'passed') return 'ok';
  if (stage.state === 'current' || stage.state === 'stopped') return tone;
  return 'muted';
}

/** A task's place among the nine stages: a bar strip for a table row, or the journey on a task's page. */
export function StageTrack({
  journey,
  variant,
  /** False while the data that decides the stage is still loading, so its arrival is not drawn as a move. */
  settled = true,
}: {
  journey: Journey;
  variant: 'mini' | 'full';
  settled?: boolean;
}) {
  if (variant === 'mini') {
    return (
      <span
        className={cx('stage-mini', `tone-${journey.tone}`, `is-${journey.motion}`)}
        role="img"
        aria-label={journeyLabel(journey)}
      >
        {journey.stages.map((s) => (
          <i key={s.key} className={`is-${s.state}`} />
        ))}
      </span>
    );
  }
  return <FullTrack journey={journey} settled={settled} />;
}

function FullTrack({ journey, settled }: { journey: Journey; settled: boolean }) {
  // The stage the mark was at before this render, so a move can be drawn from there to here.
  const [seen, setSeen] = useState(journey.at);
  const [from, setFrom] = useState<number | null>(null);
  // Whether the stage was settled at the last render: a change that comes with the data settling
  // is the page learning where the task is, not the task moving.
  const [wasSettled, setWasSettled] = useState(settled);
  if (seen !== journey.at) {
    setFrom(wasSettled ? seen : null);
    setSeen(journey.at);
  }
  if (wasSettled !== settled) setWasSettled(settled);

  return (
    <div
      className={cx('journey', `tone-${journey.tone}`, `is-${journey.motion}`)}
      style={{ '--at': journey.at, '--from': from ?? journey.at } as CSSProperties}
    >
      <ol className="journey-rail" aria-label="Progress">
        {journey.stages.map((s) => (
          <li
            key={s.key}
            className={cx('journey-step', `is-${s.state}`)}
            aria-current={s.state === 'current' || s.state === 'stopped' ? 'step' : undefined}
          >
            <StateMark
              key={s.state === 'current' ? `${s.key}-${journey.at}` : s.key}
              tone={markTone(s, journey.tone)}
              live={s.state === 'current' && journey.motion === 'moving'}
              className={cx(
                'journey-mark',
                (s.state === 'stopped' || (from !== null && s.state === 'current')) && 'fx-attention',
              )}
            />
            <span className="journey-label" aria-hidden="true">
              {s.label}
            </span>
            <span className="sr-only">{`${s.label}: ${WORD[s.state]}`}</span>
            {s.state === 'stopped' && journey.note ? <span className="journey-note">{journey.note}</span> : null}
          </li>
        ))}
      </ol>
      {from !== null && from !== journey.at ? (
        <span key={`${from}-${journey.at}`} className="journey-spark" aria-hidden="true" />
      ) : null}
      <p className="journey-where">{journey.at === STAGE_COUNT - 1 && journey.motion === 'done' ? 'Done' : `Stage ${journey.at + 1} of ${STAGE_COUNT} · ${journey.where}`}</p>
    </div>
  );
}
