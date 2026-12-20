import { chatRunHref } from '../lib/chatRunLink';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { Run } from '../types';
import { useRuns, useTask } from '../queries';
import { useParamState } from '../useParamState';
import { Empty } from '../components/Empty';
import { Field } from '../components/Field';
import { IdChip } from '../components/IdChip';
import { ListSkeleton } from '../components/ListSkeleton';
import { LoadProblem } from '../components/LoadProblem';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { StatusPill } from '../components/StatusPill';
import { runDisplayStatus, runEnding } from '../lib/runEnding';
import { Table, type Column } from '../components/Table';
import { cx, formatCost } from '../lib/format';
import { elapsedMs, formatDuration, parseTime } from '../lib/time';
import { useNow } from '../lib/clock';
import { agentLabel } from '../lib/agentLabel';
import { axisMinutes, runBar } from '../lib/runbar';
import { toneFor, type Tone } from '../lib/status';
import './Runs.css';
import './work.css';

const STATUS_OPTIONS: [string, string][] = [
  ['', 'Any status'],
  ['starting,running', 'Active'],
  ['succeeded', 'Succeeded'],
  ['failed', 'Failed'],
  ['stalled', 'Stalled'],
  ['timed_out', 'Timed out'],
  ['denied', 'Denied'],
  ['cancelled', 'Cancelled'],
  ['interrupted', 'Interrupted'],
];

/** Output silence after which a live run's bar draws its yellow quiet part (same rule as Run detail). */
const QUIET_AFTER_MS = 5 * 60_000;

/** The "why it ended" line takes the colour of the run's tone; other tones keep the muted colour. */
const WHY_TONE: Partial<Record<Tone, string>> = { danger: 'tone-danger', warn: 'tone-warn' };

const isActive = (run: Run) => run.status === 'starting' || run.status === 'running';

/**
 * Why a run ended, in one line: the first line of its error, else the plain sentence of its ending.
 * Empty while it runs and when it succeeded.
 */
export function endedWhy(run: Run, now: number): string {
  if (isActive(run) || run.status === 'succeeded') return '';
  const firstLine = run.error?.split('\n').map((l) => l.trim()).find((l) => l !== '');
  return firstLine ?? runEnding(run, { now })?.sentence ?? '';
}

/**
 * The run's task: its title links to the run, and a line under it names the project and task. A
 * run with no task is a chat turn; it is named for the agent and has no task chip.
 */
function TaskCell({ run }: { run: Run }) {
  const task = useTask(run.task_id);
  if (!run.task_id) {
    return (
      <div className="run-task">
        <Link className="run-task-title" to={chatRunHref(run)}>
          Chat with {agentLabel(run.role)}
        </Link>
        <span className="run-task-meta">{run.project}</span>
      </div>
    );
  }
  return (
    <div className="run-task">
      {task.isSuccess ? (
        <Link className="run-task-title" to={`/runs/${run.id}`}>
          {task.data.task.title}
        </Link>
      ) : task.isError ? (
        <span className="run-task-title muted">Task unavailable</span>
      ) : (
        <span className="run-task-title muted">Loading task…</span>
      )}
      <span className="run-task-meta">
        {run.project} · task{' '}
        <Link to={`/tasks/${run.task_id}`}>
          <IdChip id={run.task_id} />
        </Link>
      </span>
    </div>
  );
}

/** A live run: how long it has run and whether output still flows, on one shared time axis. */
function RunActivity({ run, now, scale }: { run: Run; now: number; scale: number }) {
  const start = parseTime(run.started_at);
  if (!start) return <>—</>;
  if (!isActive(run)) return <span className="run-act-text">{formatDuration(elapsedMs(start, parseTime(run.ended_at), now))}</span>;
  const last = parseTime(run.last_output_at);
  const quietMs = now - (last ?? start).getTime();
  const quiet = quietMs > QUIET_AFTER_MS;
  const bar = runBar(start.getTime(), last?.getTime() ?? null, now, scale, QUIET_AFTER_MS);
  return (
    <div className={cx('run-act', quiet && 'is-quiet')}>
      <div className="run-act-track" aria-hidden="true">
        <span className="run-act-flow" style={{ width: `${bar.flow}%` }} />
        {bar.quiet > 0 ? <span className="run-act-quiet" style={{ left: `${bar.flow}%`, width: `${bar.quiet}%` }} /> : null}
      </div>
      <span className="run-act-text">
        {formatDuration(elapsedMs(start, null, now))}
        {' · '}
        {quiet ? <span className="warn-text">quiet for {formatDuration(quietMs)}</span> : <>output {last ? <RelTime value={run.last_output_at} /> : 'none yet'}</>}
      </span>
    </div>
  );
}

export function Runs() {
  const [project, setProject] = useParamState('project');
  const [status, setStatus] = useParamState('status');
  const runs = useRuns({ project, status, limit: 200 });
  const now = useNow();
  const loaded = runs.data !== undefined;
  const filtered = project !== '' || status !== '';

  const options = STATUS_OPTIONS.some(([value]) => value === status)
    ? STATUS_OPTIONS
    : [...STATUS_OPTIONS, [status, status] as [string, string]];

  const rows = useMemo(() => runs.data ?? [], [runs.data]);
  const active = useMemo(() => rows.filter(isActive), [rows]);
  const ended = useMemo(() => rows.filter((r) => !isActive(r)), [rows]);
  // One time axis for every live bar, sized to the longest run, so the bars compare.
  const scale = useMemo(() => {
    const elapsed = active.flatMap((r) => {
      const start = parseTime(r.started_at);
      return start ? [elapsedMs(start, null, now)] : [];
    });
    return elapsed.length > 0 ? axisMinutes(Math.max(...elapsed)) : 0;
  }, [active, now]);

  const clear = () => {
    setProject('');
    setStatus('');
  };

  const columns: Column<Run>[] = [
    { key: 'status', header: 'Status', width: 9, cell: (r) => <StatusPill kind="run" status={runDisplayStatus(r)} /> },
    {
      key: 'task',
      header: 'Run',
      wide: true,
      cell: (r) => {
        const why = endedWhy(r, now);
        return (
          <div className="cell-stack">
            <TaskCell run={r} />
            {why ? (
              <div className={cx('work-why', WHY_TONE[toneFor('run', runDisplayStatus(r))])} title={why}>
                {why}
              </div>
            ) : null}
          </div>
        );
      },
    },
    { key: 'activity', header: 'Activity', width: 13, cell: (r) => <RunActivity run={r} now={now} scale={scale} /> },
    {
      key: 'agent',
      header: 'Agent',
      width: 13,
      cell: (r) => (
        <div className="run-agent">
          <span>{agentLabel(r.role)}</span>
          <span className="muted small">{r.harness}{r.model ? ` · ${r.model}` : ''}</span>
        </div>
      ),
    },
    { key: 'started', header: 'Started', width: 6, cell: (r) => <RelTime value={r.started_at} /> },
    { key: 'cost', header: 'Cost', width: 5, cell: (r) => <span className="work-num">{formatCost(r.cost_usd, r.cost_estimated)}</span> },
  ];

  const emptyNode = filtered ? (
    <>
      No runs match these filters.{' '}
      <button type="button" className="link-button" onClick={clear}>
        Clear filters
      </button>
    </>
  ) : (
    'No runs yet. A run is one agent session: one appears when a task starts or you message an agent in Chat.'
  );

  return (
    <>
      <PageHeader title="Runs" />
      <div className="filter-bar">
        <ProjectSelect value={project} onChange={setProject} />
        <Field label="Status">
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {filtered ? (
          <button type="button" className="link-button runs-clear" onClick={clear}>
            Clear filters
          </button>
        ) : null}
      </div>
      <LoadProblem
        error={runs.error}
        hasData={loaded}
        stale={
          <>
            Cannot reach onett. Showing the list from <RelTime value={new Date(runs.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing="Cannot reach onett. Runs will appear when it answers."
        onRetry={() => void runs.refetch()}
      />
      {runs.isPending ? <ListSkeleton label="Loading runs…" rows={5} /> : null}
      {loaded && rows.length === 0 ? <Empty>{emptyNode}</Empty> : null}
      {loaded && active.length > 0 ? (
        <section className="section work-rows" aria-label="Running now">
          <h2 className="work-head">
            Running now <span className="work-count">{active.length}</span>
          </h2>
          <Table columns={columns} rows={active} rowKey={(r) => r.id} empty="" />
        </section>
      ) : null}
      {loaded && ended.length > 0 ? (
        <section className="section work-rows" aria-label="Ended">
          <h2 className="work-head">
            Ended <span className="work-count">{ended.length}</span>
          </h2>
          <Table columns={columns} rows={ended} rowKey={(r) => r.id} empty="" />
        </section>
      ) : null}
    </>
  );
}
