import { chatRunHref } from '../lib/chatRunLink';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { Run } from '../types';
import { useRuns, useTask } from '../queries';
import { useParamState } from '../useParamState';
import { Field } from '../components/Field';
import { IdChip } from '../components/IdChip';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { StatusPill } from '../components/StatusPill';
import { runDisplayStatus, runEnding } from '../lib/runEnding';
import { outputState } from '../lib/runbar';
import { Table, type Column } from '../components/Table';
import { ErrorLine } from '../components/ErrorLine';
import { formatCost } from '../lib/format';
import { elapsedMs, formatDuration, parseTime } from '../lib/time';
import { useNow } from '../lib/clock';
import { agentLabel } from '../lib/agentLabel';
import './Runs.css';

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

const isActive = (run: Run) => run.status === 'starting' || run.status === 'running';

/**
 * The run's task: its title links to the run, and a line under it names the project and task. A
 * run with no task is a chat turn; it is named for the agent and has no task chip.
 */
const REASON_CAUSES = new Set(['failed', 'stalled', 'timed_out', 'denied', 'rate_limited']);

/** Why an ended run stopped, in one line: its error without the prefix the pill already says. */
function stopReason(run: Run, now: number): { text: string; full: string } | undefined {
  const cause = runEnding(run, { now })?.cause;
  if (!cause || !REASON_CAUSES.has(cause)) return undefined;
  if (cause === 'rate_limited') {
    const text = `${run.harness} hit its rate limit.`;
    return { text, full: run.error?.trim() || text };
  }
  const full = (run.error ?? '').trim();
  const first = full.split('\n')[0].replace(/^(denied|rate limited): /, '').trim();
  return first ? { text: first, full } : undefined;
}

function TaskCell({ run, now }: { run: Run; now: number }) {
  const task = useTask(run.task_id);
  const reason = stopReason(run, now);
  const reasonLine = reason ? (
    <span className="run-task-meta run-task-reason" title={reason.full}>
      {reason.text}
    </span>
  ) : null;
  if (!run.task_id) {
    return (
      <div className="run-task">
        <Link className="run-task-title" to={chatRunHref(run)}>
          Chat with {agentLabel(run.role)}
        </Link>
        <span className="run-task-meta">{run.project}</span>
        {reasonLine}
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
      {reasonLine}
    </div>
  );
}

export function Runs() {
  const [project, setProject] = useParamState('project');
  const [status, setStatus] = useParamState('status');
  const runs = useRuns({ project, status, limit: 200 });
  const now = useNow();

  const options = STATUS_OPTIONS.some(([value]) => value === status)
    ? STATUS_OPTIONS
    : [...STATUS_OPTIONS, [status, status] as [string, string]];

  // The server returns runs newest first. Array sort is stable, so moving active runs to the top
  // keeps that order inside each group.
  const rows = useMemo(
    () => (runs.data ? [...runs.data].sort((a, b) => Number(isActive(b)) - Number(isActive(a))) : []),
    [runs.data],
  );

  const columns: Column<Run>[] = [
    { key: 'status', header: 'Status', width: 8.5, cell: (r) => <StatusPill kind="run" status={runDisplayStatus(r)} /> },
    { key: 'task', header: 'Task', wide: true, cell: (r) => <TaskCell run={r} now={now} /> },
    { key: 'role', header: 'Role', width: 9, cell: (r) => agentLabel(r.role) },
    {
      key: 'harness',
      header: 'Harness · model',
      width: 13,
      cell: (r) => (
        <>
          {r.harness}
          {r.model ? ` · ${r.model}` : ''}
        </>
      ),
    },
    { key: 'started', header: 'Started', width: 7, cell: (r) => <RelTime value={r.started_at} /> },
    {
      key: 'duration',
      header: 'Duration',
      width: 8,
      cell: (r) => {
        const start = parseTime(r.started_at);
        if (!start) return '—';
        const elapsed = formatDuration(elapsedMs(start, parseTime(r.ended_at), now));
        if (!isActive(r)) return elapsed;
        const { quietMs, quiet } = outputState(r, now);
        const lastOutput = parseTime(r.last_output_at);
        const startedAt = parseTime(r.started_at);
        const hasOutput = !!lastOutput && !!startedAt && lastOutput > startedAt;
        return (
          <div className="run-task run-duration-cell">
            <span>{elapsed}</span>
            <span className="run-task-meta">
              {quiet ? (
                <span className="warn-text">quiet for {Math.floor(quietMs / 60_000)}m</span>
              ) : (
                <>output {hasOutput && r.last_output_at ? <RelTime value={r.last_output_at} /> : 'none yet'}</>
              )}
            </span>
          </div>
        );
      },
    },
    { key: 'cost', header: 'Cost', width: 6, cell: (r) => formatCost(r.cost_usd, r.cost_estimated) },
  ];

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
      </div>
      <ErrorLine error={runs.error} />
      {runs.isPending ? <p className="muted">Loading runs…</p> : null}
      {runs.isSuccess ? (
        <Table
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          empty={
            project || status
              ? 'No runs match these filters.'
              : 'No runs yet. A run is one agent session: one appears when a task starts or you message an agent in Chat.'
          }
        />
      ) : null}
    </>
  );
}
