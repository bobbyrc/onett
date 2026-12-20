import { Link, useParams } from 'react-router-dom';
import type { Task } from '../types';
import { useGoal } from '../queries';
import { goalProgress } from '../lib/goals';
import { cx } from '../lib/format';
import { journeyOf } from '../lib/taskJourney';
import { taskWhy } from '../lib/taskWhy';
import { Callout } from '../components/Callout';
import { GoalActions } from '../components/GoalActions';
import { GoalProgressBar } from '../components/GoalProgress';
import { IdChip } from '../components/IdChip';
import { ListSkeleton } from '../components/ListSkeleton';
import { LoadProblem } from '../components/LoadProblem';
import { Markdown } from '../components/Markdown';
import { NotFound, isNotFound } from '../components/NotFound';
import { PageHeader } from '../components/PageHeader';
import { RelTime } from '../components/RelTime';
import { StageTrack } from '../components/StageTrack';
import { StatusPill } from '../components/StatusPill';
import { Table, type Column } from '../components/Table';
import './work.css';
import './GoalDetail.css';

const columns: Column<Task>[] = [
  { key: 'status', header: 'Status', cell: (t) => <StatusPill status={t.status} /> },
  { key: 'title', header: 'Task', wide: true, cell: (t) => <Link to={`/tasks/${t.id}`}>{t.title}</Link> },
  {
    key: 'stage',
    header: 'Stage',
    cell: (t) => {
      const journey = journeyOf(t);
      return (
        <div className="goal-stage">
          <StageTrack journey={journey} variant="mini" />
          <span className="goal-stage-where">{journey.where}</span>
        </div>
      );
    },
  },
  { key: 'kind', header: 'Kind', cell: (t) => t.kind },
  { key: 'updated', header: 'Updated', cell: (t) => <RelTime value={t.updated_at} /> },
];

export function GoalDetail() {
  const { id = '' } = useParams();
  const detail = useGoal(id);
  if (detail.isError && isNotFound(detail.error)) return <NotFound what="goal" />;
  if (!detail.data && detail.isError) {
    return (
      <LoadProblem
        error={detail.error}
        hasData={false}
        stale=""
        missing="Cannot reach onett. This goal will load when it answers."
        onRetry={() => void detail.refetch()}
      />
    );
  }
  if (!detail.data) return <ListSkeleton label="Loading goal…" rows={3} />;

  const { goal, tasks } = detail.data;
  // What the goal waits on: blocked tasks first (they need a fix), then the ones awaiting approval.
  const holding = [
    ...tasks.filter((t) => t.status === 'blocked'),
    ...tasks.filter((t) => t.status === 'awaiting_approval'),
  ];
  return (
    <>
      <PageHeader
        title={
          <>
            {goal.title} <StatusPill kind="goal" status={goal.status} />
          </>
        }
        actions={<GoalActions goal={goal} />}
      />
      <LoadProblem
        error={detail.error}
        hasData
        stale={
          <>
            Cannot reach onett. Showing this goal as of <RelTime value={new Date(detail.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing=""
        onRetry={() => void detail.refetch()}
      />
      <p className="goal-meta muted">
        <span>
          {goal.project} · {goal.turns} orchestrator {goal.turns === 1 ? 'turn' : 'turns'}
        </span>
        <IdChip id={goal.id} />
        {goal.conversation_id ? <Link to={`/chat/${goal.conversation_id}`}>Open conversation</Link> : null}
      </p>
      <section className="goal-state work-card" aria-label="Progress">
        <GoalProgressBar progress={goalProgress(tasks)} large />
        {(goal.stalled_turns ?? 0) > 0 ? (
          <p className="work-why tone-warn">
            The orchestrator has taken {goal.stalled_turns} {goal.stalled_turns === 1 ? 'turn' : 'turns'} without progress.
          </p>
        ) : null}
        {holding.length > 0 ? (
          <>
            <h2 className="goal-holding-head">What is holding it up</h2>
            <ul className="goal-holding">
              {holding.map((t) => (
                <li key={t.id}>
                  <StatusPill status={t.status} />
                  <div className="cell-stack">
                    <Link to={`/tasks/${t.id}`}>{t.title}</Link>
                    <div className={cx('work-why', t.status === 'blocked' ? 'tone-danger' : 'tone-accent')}>{taskWhy(t)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      {goal.summary ? (
        <Callout tone={goal.status === 'blocked' ? 'danger' : 'info'} title={goal.status === 'blocked' ? 'Blocked' : 'Summary'}>{goal.summary}</Callout>
      ) : null}
      {goal.body ? (
        <div className="goal-body">
          <Markdown text={goal.body} />
        </div>
      ) : null}
      <section className="section">
        <h2 className="work-head">
          Tasks <span className="work-count">{tasks.length}</span>
        </h2>
        <div className="work-rows">
          <Table columns={columns} rows={tasks} rowKey={(t) => t.id} empty="No tasks have been queued for this goal yet." />
        </div>
      </section>
    </>
  );
}
