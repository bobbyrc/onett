import { Link, useParams } from 'react-router-dom';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { cx, formatCacheHit, formatCost, formatTokens, shortId } from '../lib/format';
import { isActiveRun } from '../lib/status';
import { elapsedMs, formatDuration, parseTime } from '../lib/time';
import { useNow } from '../lib/clock';
import { axisMinutes, axisTicks, runBar } from '../lib/runbar';
import { agentLabel } from '../lib/agentLabel';
import { useCan } from '../auth';
import { useCancelRun, useRun, useStats, useTask } from '../queries';
import { runDisplayStatus, runEnding } from '../lib/runEnding';
import { Button } from '../components/Button';
import { ErrorLine } from '../components/ErrorLine';
import { IdChip } from '../components/IdChip';
import { ListSkeleton } from '../components/ListSkeleton';
import { LoadProblem } from '../components/LoadProblem';
import { LogViewer, type LogViewerHandle } from '../components/LogViewer';
import { NotFound, isNotFound } from '../components/NotFound';
import { RelTime } from '../components/RelTime';
import { RunEnding } from '../components/RunEnding';
import { RetryTaskControl } from '../components/TaskActions';
import { StatusPill } from '../components/StatusPill';
import './RunDetail.css';
import './work.css';

/** Output silence after which the time bar draws its yellow quiet part (same rule as Overview). */
const QUIET_AFTER_MS = 5 * 60_000;

/** Task statuses Task detail offers Retry for. */
const RETRYABLE = ['blocked', 'failed', 'cancelled'];

export function RunDetail() {
  const { id = '' } = useParams();
  const run = useRun(id);
  const task = useTask(run.data?.task_id ?? '');
  const cancel = useCancelRun(id);
  const now = useNow();
  const canOperate = useCan('operate');
  const stats = useStats();
  const logRef = useRef<LogViewerHandle>(null);
  const [problemSeq, setProblemSeq] = useState<number | undefined>();
  const onProblemSeq = useCallback((seq: number | undefined) => setProblemSeq(seq), []);

  if (run.isError && isNotFound(run.error)) return <NotFound what="run" />;
  if (!run.data && run.isError)
    return (
      <LoadProblem
        error={run.error}
        hasData={false}
        stale=""
        missing="Cannot reach onett. This run will load when it answers."
        onRetry={() => void run.refetch()}
      />
    );
  if (!run.data) return <ListSkeleton label="Loading run…" rows={3} />;

  const r = run.data;
  const active = isActiveRun(r.status);
  const start = parseTime(r.started_at);
  const end = parseTime(r.ended_at);
  const lastOutput = parseTime(r.last_output_at);
  const holdUntil = stats.data?.holds.find((h) => h.harness === r.harness)?.until;
  const ending = runEnding(r, { holdUntil, now });
  // A run the task has already moved past: the next step is that newer run, not a retry.
  const newer = (task.data?.runs ?? [])
    .filter((x) => x.id !== r.id && (parseTime(x.started_at)?.getTime() ?? 0) > (start?.getTime() ?? 0))
    .sort((a, b) => (parseTime(b.started_at)?.getTime() ?? 0) - (parseTime(a.started_at)?.getTime() ?? 0))[0];
  const title = [agentLabel(r.role), r.project].filter(Boolean).join(' · ');

  return (
    <div className="run-detail">
      <header className="page-header run-header">
        <div className="run-heading">
          <h1>
            {title} <StatusPill kind="run" status={runDisplayStatus(r)} />
          </h1>
          <p className="run-sub muted">
            {r.harness}
            {r.model ? ` · ${r.model}` : ''}
            {r.task_id ? (
              <>
                {' · '}
                <Link to={`/tasks/${r.task_id}`}>{task.data?.task.title ?? shortId(r.task_id)}</Link>
                {' · '}
                <Link to={`/chat/task/${r.task_id}`}>Open conversation</Link>
              </>
            ) : r.conversation_id ? (
              <>
                {' · '}
                <Link to={`/chat/${r.conversation_id}`}>Conversation</Link>
              </>
            ) : null}
          </p>
        </div>
        {active && canOperate ? (
          <div className="page-actions">
            <Button variant="danger" confirm disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel run
            </Button>
          </div>
        ) : null}
      </header>
      <ErrorLine error={cancel.error} />
      <LoadProblem
        error={run.error}
        hasData
        stale={
          <>
            Cannot reach onett. Showing this run as of <RelTime value={new Date(run.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing=""
        onRetry={() => void run.refetch()}
      />

      {ending ? (
        <RunEnding
          ending={ending}
          error={r.error}
          actions={
            <>
              {problemSeq !== undefined ? (
                <button type="button" className="link-button" onClick={() => logRef.current?.scrollToSeq(problemSeq)}>
                  Show in log
                </button>
              ) : null}
              {r.task_id && newer ? <Link to={`/runs/${newer.id}`}>Newest run</Link> : null}
              {r.task_id && !newer && task.data && RETRYABLE.includes(task.data.task.status) ? <RetryTaskControl taskId={r.task_id} /> : null}
              {r.task_id ? <Link to={`/tasks/${r.task_id}`}>Open task</Link> : null}
              {!r.task_id && r.conversation_id ? <Link to={`/chat/${r.conversation_id}`}>Open conversation</Link> : null}
            </>
          }
        />
      ) : null}

      {start ? (
        <TimeStrip tone={ending?.tone ?? 'done'} active={active} start={start} end={end} lastOutput={lastOutput} now={now} />
      ) : null}

      <dl className="run-facts work-facts">
        <Fact label="Branch">{r.branch ? <span className="mono">{r.branch}</span> : '—'}</Fact>
        <Fact label="Cost">{formatCost(r.cost_usd, r.cost_estimated)}</Fact>
        <Fact label="Tokens">{`in ${formatTokens(r.input_tokens)} · out ${formatTokens(r.output_tokens)}`}</Fact>
        {formatCacheHit(r.input_tokens, r.cached_input_tokens) ? (
          <Fact label="Cache hit">
            {`${formatCacheHit(r.input_tokens, r.cached_input_tokens)} (read ${formatTokens(r.cached_input_tokens ?? 0)} · written ${formatTokens(r.cache_write_tokens ?? 0)})`}
          </Fact>
        ) : null}
        <Fact label="Started">
          <RelTime value={r.started_at} />
        </Fact>
        <Fact label="Duration">{start ? formatDuration(elapsedMs(start, end, now)) : '—'}</Fact>
        {end ? <Fact label="Exit code">{r.exit_code}</Fact> : null}
      </dl>
      <details className="run-more">
        <summary className="link-button">More</summary>
        <dl className="run-facts work-facts">
          <Fact label="Workdir">{r.workdir ? <span className="mono">{r.workdir}</span> : '—'}</Fact>
          <Fact label="Session">{r.session_id ? <span className="mono">{r.session_id}</span> : '—'}</Fact>
          <Fact label="Run ID">
            <IdChip id={r.id} />
          </Fact>
        </dl>
      </details>

      <LogViewer ref={logRef} runId={r.id} active={active} onProblemSeq={onProblemSeq} />
    </div>
  );
}

/**
 * The run's bar on its own time axis. A live run is drawn to its elapsed time, green up to the
 * last output and yellow after a quiet spell. A finished run is one solid bar in its ending's colour.
 */
function TimeStrip({
  tone,
  active,
  start,
  end,
  lastOutput,
  now,
}: {
  tone: 'done' | 'stop' | 'call' | 'off';
  active: boolean;
  start: Date;
  end: Date | null;
  lastOutput: Date | null;
  now: number;
}) {
  const stop = active || !end ? now : end.getTime();
  const elapsed = Math.max(0, stop - start.getTime());
  const scale = axisMinutes(elapsed);
  const bar = active
    ? runBar(start.getTime(), lastOutput?.getTime() ?? null, now, scale, QUIET_AFTER_MS)
    : runBar(start.getTime(), null, stop, scale, Infinity);
  const quietMs = lastOutput ? now - lastOutput.getTime() : elapsed;
  const quiet = active && quietMs > QUIET_AFTER_MS;

  return (
    <section className={cx('run-time', active ? 'is-live' : `run-time--${tone}`, quiet && 'is-quiet')} aria-label="Run time">
      <div className="run-time-head">
        <div className="run-time-ticks" aria-hidden="true">
          {axisTicks(scale).map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
        <p className="run-time-text">
          {formatDuration(elapsed)}
          {active ? (
            <>
              {' · '}
              {quiet ? (
                <span className="warn-text">quiet for {formatDuration(quietMs)}</span>
              ) : (
                <>output {lastOutput ? <RelTime value={lastOutput.toISOString()} /> : 'none yet'}</>
              )}
            </>
          ) : null}
        </p>
      </div>
      <div className="run-time-track" aria-hidden="true">
        <span className="run-flow" style={{ width: `${bar.flow}%` }} />
        {bar.quiet > 0 ? <span className="run-quiet" style={{ left: `${bar.flow}%`, width: `${bar.quiet}%` }} /> : null}
      </div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="work-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
