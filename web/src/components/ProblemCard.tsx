import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { Problem } from '../types';
import { useCan } from '../auth';
import { keys } from '../keys';
import { useCancelTask, useTask } from '../queries';
import { loopLabel } from '../lib/loopLabel';
import { buildNeeds } from '../lib/needs';
import { needWords, releaseFailure } from '../lib/needWords';
import type { Tone } from '../lib/status';
import { Button } from './Button';
import { ErrorLine } from './ErrorLine';
import { RetryTasksButton } from './RetryTasksButton';
import { Shape } from './Shape';
import './ApprovalCard.css';

type Decided = (word: string, tone: Tone) => void;

/**
 * A problem as a card: what happened, what you can do and the buttons. The cards differ by kind
 * (one blocked task, a group of them, failing loops, a blocked goal) in words and actions only.
 */
export function ProblemCard({
  problem,
  now,
  hotkeys = false,
  heading: H = 'h3',
  showTask = true,
  happened,
  children,
  onDecided,
}: {
  problem: Problem;
  now: number;
  hotkeys?: boolean;
  heading?: 'h2' | 'h3';
  /** False on the task's own page: no title, no link to the task, and the page's own retry and cancel follow as `children`. */
  showTask?: boolean;
  /** What to show under "What happened" for a failed release, in place of the one-line reason: the page's timeline. */
  happened?: ReactNode;
  children?: ReactNode;
  onDecided?: Decided;
}) {
  const single = problem.kind === 'blocked_tasks' && problem.count < 2;
  const id = single ? problem.tasks?.[0]?.id : undefined;
  const task = useTask(id ?? '').data?.task;
  const w = needWords(buildNeeds([problem], [])[0], task, now);
  const key = (letter: string) => (hotkeys ? { 'data-key': letter, 'aria-keyshortcuts': letter.toUpperCase() } : {});
  const cap = (letter: string) => (hotkeys ? <kbd aria-hidden="true">{letter.toUpperCase()}</kbd> : null);
  const hotkey = (letter: string) => (hotkeys ? letter : undefined);
  const link = (to: string, label: string, letter: string | null, primary: boolean) => (
    <Link className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`} to={to} {...(letter ? key(letter) : {})}>
      {label}
      {letter ? cap(letter) : null}
    </Link>
  );
  const error = problem.detail ? (
    <pre className="dec-cmd" tabIndex={0}>
      {problem.detail}
    </pre>
  ) : null;
  const section = (title: string, body: ReactNode) => (
    <section className="ev">
      <h4>{title}</h4>
      {body}
    </section>
  );

  let body: ReactNode;
  let actions: ReactNode;
  let more: ReactNode = null;

  if (single) {
    const rf = releaseFailure(task?.blocked_reason);
    if (rf) {
      body = (
        <>
          {section('What happened', happened ?? <><p>{rf.text}</p>{error}</>)}
          {section(
            'Now',
            rf.rolledBackTo ? (
              <p>
                Onett rolled production back to <code>{rf.rolledBackTo}</code>. The earlier release is live.
              </p>
            ) : (
              <p>The release failed and was not rolled back. Check what is live.</p>
            ),
          )}
          {section(
            'What to do next',
            <p>
              {rf.incidentId
                ? 'Onett opened an incident task with the evidence. When a later release ships, this task completes by itself.'
                : 'When a later release ships, this task completes by itself.'}
            </p>,
          )}
        </>
      );
      actions = !showTask && !rf.incidentId ? null : (
        <>
          {rf.incidentId ? link(`/tasks/${rf.incidentId}`, 'Open the incident task', 'o', true) : null}
          {id && showTask ? link(`/tasks/${id}`, 'Open task', rf.incidentId ? null : 'o', !rf.incidentId) : null}
          {id && showTask ? <RetryTasksButton ids={[id]} label="Retry" hotkey={hotkey('r')} onDone={() => onDecided?.('Retrying', 'info')} /> : null}
        </>
      );
    } else {
      body = (
        <>
          {section('What happened', <><p>{task?.blocked_reason ?? problem.title}</p>{error}</>)}
          {section(
            'What you can do',
            <ul className="dec-opts">
              <li>
                <b>Retry task.</b> Onett queues the task for another attempt. To retry it with a note for the agent, open the task.
              </li>
              <li>
                <b>Cancel task.</b> Stops the task for good.
              </li>
            </ul>,
          )}
        </>
      );
      actions = id ? (
        <>
          <RetryTasksButton ids={[id]} label="Retry task" variant="primary" hotkey={hotkey('r')} onDone={() => onDecided?.('Retrying', 'info')} />
          <CancelTask id={id} keyProps={key('x')} cap={cap('x')} onDecided={onDecided} />
        </>
      ) : null;
      more = id ? (
        <p className="dec-more">
          <Link to={`/tasks/${id}`} {...key('o')}>
            Open the task's whole story
          </Link>
        </p>
      ) : null;
    }
  } else if (problem.kind === 'blocked_tasks') {
    const tasks = problem.tasks ?? [];
    const retryLabel = tasks.length === problem.count ? `Retry all ${problem.count}` : `Retry ${tasks.length} of ${problem.count}`;
    body = (
      <>
        {section(
          'What happened',
          <>
            <p>{problem.count} tasks stopped for the same reason.</p>
            {error}
            <ul className="dec-tasks">
              {tasks.map((t) => (
                <li key={t.id}>
                  <Link to={`/tasks/${t.id}`}>{t.title}</Link>{' '}
                  <span className="muted">
                    attempt {t.attempts} of {t.max_attempts}
                  </span>
                </li>
              ))}
            </ul>
          </>,
        )}
        {section(
          'What you can do',
          <ul className="dec-opts">
            <li>
              <b>Check again.</b> Retries the task blocked most recently, to see whether the cause is gone.
            </li>
            <li>
              <b>{retryLabel}.</b> Queues every one of them again.
            </li>
          </ul>,
        )}
      </>
    );
    actions = (
      <>
        {tasks.length ? (
          <>
            <RetryTasksButton ids={[tasks[0].id]} label="Check again" variant="primary" hotkey={hotkey('r')} onDone={() => onDecided?.('Retrying', 'info')} />
            <RetryTasksButton ids={tasks.map((t) => t.id)} label={retryLabel} confirm onDone={() => onDecided?.('Retrying', 'info')} />
          </>
        ) : null}
        {link(`/tasks?project=${encodeURIComponent(problem.project)}&status=blocked`, 'Open tasks', 'o', false)}
      </>
    );
  } else if (problem.kind === 'failing_loops') {
    body = (
      <>
        {section(
          'What happened',
          <>
            <ul className="dec-tasks">
              {(problem.loops ?? []).map((loop) => (
                <li key={loop.name}>
                  {loopLabel(loop.name)}: {loop.fails} failed {loop.fails === 1 ? 'run' : 'runs'} in a row
                </li>
              ))}
            </ul>
            {error}
          </>,
        )}
        {section('What to do next', <p>Open Loops to read each loop's last error and run it again.</p>)}
      </>
    );
    actions = link('/loops', 'Open Loops', 'o', true);
  } else {
    body = (
      <>
        {section('What happened', <p>{problem.detail || 'No reason was recorded.'}</p>)}
        {section('What to do next', <p>Open the goal to read its check-ins, then resume it or mark it done.</p>)}
      </>
    );
    actions = problem.goal_id ? link(`/goals/${problem.goal_id}`, 'Open goal', 'o', true) : null;
  }

  return (
    <article className="dec tone-danger" data-decision={problem.key}>
      <header className="dec-head">
        {showTask ? (
          <>
            <p className="dec-kind">
              <Shape tone="danger" /> {w.kind}
            </p>
            <H className="dec-title" tabIndex={-1}>
              {w.title}
            </H>
            <p className="dec-meta" title={w.age || undefined}>{w.meta.join(' · ')}</p>
          </>
        ) : (
          <H className="dec-kind">
            <Shape tone="danger" /> {w.kind}
          </H>
        )}
      </header>
      {body}
      {actions ? (
        <footer className="dec-acts">
          <div className="dec-buttons">{actions}</div>
          {more}
        </footer>
      ) : null}
      {children}
    </article>
  );
}

function CancelTask({ id, keyProps, cap, onDecided }: { id: string; keyProps: object; cap: ReactNode; onDecided?: Decided }) {
  const canOperate = useCan('operate');
  const client = useQueryClient();
  const cancel = useCancelTask(id);
  if (!canOperate) return null;
  return (
    <>
      <Button
        variant="danger"
        confirm
        disabled={cancel.isPending}
        {...keyProps}
        onClick={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              void client.invalidateQueries({ queryKey: keys.problemsAll });
              onDecided?.('Cancelled', 'muted');
            },
          })
        }
      >
        Cancel task
        {cap}
      </Button>
      <ErrorLine error={cancel.error} />
    </>
  );
}
