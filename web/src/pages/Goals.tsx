import { Link } from 'react-router-dom';
import type { Goal } from '../types';
import { useGoal, useGoals } from '../queries';
import { useCan } from '../auth';
import { goalActions, goalProgress } from '../lib/goals';
import { useParamState } from '../useParamState';
import { Field } from '../components/Field';
import { GoalActions } from '../components/GoalActions';
import { GoalProgressBar } from '../components/GoalProgress';
import { ListSkeleton } from '../components/ListSkeleton';
import { LoadProblem } from '../components/LoadProblem';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { StatusPill } from '../components/StatusPill';
import { Table, type Column } from '../components/Table';
import { cx } from '../lib/format';
import './work.css';
import './Goals.css';

const STATUSES = ['active', 'paused', 'blocked', 'done'];

/** The one line under a goal's title that says why it needs a look, or '' when it does not. */
export function goalWhy(g: Pick<Goal, 'status' | 'summary' | 'stalled_turns'>): string {
  if (g.status === 'blocked') {
    const first = (g.summary ?? '').split('\n').map((l) => l.trim()).find((l) => l !== '');
    return first ?? 'Blocked. No reason was recorded.';
  }
  const n = g.stalled_turns ?? 0;
  return n > 0 ? `No progress for ${n} ${n === 1 ? 'turn' : 'turns'}.` : '';
}

/** A goal's progress bar, read from its own detail (the list rows do not carry tasks). */
function GoalRowProgress({ id }: { id: string }) {
  const detail = useGoal(id);
  if (detail.data) return <GoalProgressBar progress={goalProgress(detail.data.tasks)} />;
  if (detail.isError) return <span className="muted small">not available</span>;
  return <span className="muted small">…</span>;
}

const baseColumns: Column<Goal>[] = [
  { key: 'status', header: 'Status', width: 8, cell: (g) => <StatusPill kind="goal" status={g.status} /> },
  {
    key: 'title',
    header: 'Goal',
    wide: true,
    cell: (g) => {
      const why = goalWhy(g);
      return (
        <div className="cell-stack">
          <Link to={`/goals/${g.id}`}>{g.title}</Link>
          {why ? (
            <div className={cx('work-why', g.status === 'blocked' ? 'tone-danger' : 'tone-warn')} title={why}>
              {why}
            </div>
          ) : null}
        </div>
      );
    },
  },
  { key: 'progress', header: 'Progress', width: 16, cell: (g) => <GoalRowProgress id={g.id} /> },
  { key: 'project', header: 'Project', width: 9, cell: (g) => g.project },
  { key: 'turns', header: 'Turns', width: 4, cell: (g) => <span className="work-num">{g.turns}</span> },
  { key: 'updated', header: 'Updated', width: 6, cell: (g) => <RelTime value={g.updated_at} /> },
];
const controlsColumn: Column<Goal> = {
  key: 'actions',
  header: 'Controls',
  width: 17,
  cell: (g) =>
    goalActions(g.status).length > 0 ? (
      <div className="goal-controls">
        <GoalActions goal={g} />
      </div>
    ) : null,
};

export function Goals() {
  const [project, setProject] = useParamState('project');
  const [status, setStatus] = useParamState('status');
  const goals = useGoals({ project: project || undefined, status: status || undefined });
  const canOperate = useCan('operate');
  const loaded = goals.data !== undefined;
  // Done goals have no controls; skip the column when no row in view has any.
  const showControls = canOperate && (goals.data ?? []).some((g) => goalActions(g.status).length > 0);
  const columns = showControls ? [...baseColumns, controlsColumn] : baseColumns;
  const clear = () => {
    setProject('');
    setStatus('');
  };
  const filtered = Boolean(project || status);
  const empty = filtered ? (
    <>
      No goals match these filters.{' '}
      <button type="button" className="link-button goals-clear" onClick={clear}>
        Clear filters
      </button>
    </>
  ) : (
    <>
      No goals yet. A goal keeps the orchestrator working unattended on an objective you state. To start one, ask for it
      in <Link to="/chat">Chat</Link>, or run <code>onett goal create --project P --title T</code>.
    </>
  );
  return (
    <>
      <PageHeader title="Goals" />
      <div className="filter-bar">
        <ProjectSelect value={project} onChange={setProject} />
        <Field label="Status">
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        {filtered ? (
          <button type="button" className="link-button goals-clear" onClick={clear}>
            Clear filters
          </button>
        ) : null}
      </div>
      <LoadProblem
        error={goals.error}
        hasData={loaded}
        stale={
          <>
            Cannot reach onett. Showing the list from <RelTime value={new Date(goals.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing="Cannot reach onett. Goals will appear when it answers."
        onRetry={() => void goals.refetch()}
      />
      {goals.isPending ? <ListSkeleton label="Loading goals…" rows={3} /> : null}
      {loaded ? (
        <div className="work-rows">
          <Table columns={columns} rows={goals.data ?? []} rowKey={(g) => g.id} empty={empty} />
        </div>
      ) : null}
    </>
  );
}
