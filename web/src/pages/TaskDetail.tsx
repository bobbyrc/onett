import { releaseFailure } from '../lib/needWords';
import { ProblemCard } from '../components/ProblemCard';
import { Link, useParams } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { Deployment, Run, Task } from '../types';
import { DEPLOYMENT_LIMIT, useDeployments, usePausedProjects, useTask } from '../queries';
import { useCan } from '../auth';
import { ApprovalCard } from '../components/ApprovalCard';
import { BlockedReason } from '../components/BlockedReason';
import { Callout } from '../components/Callout';
import { IdChip } from '../components/IdChip';
import { ListSkeleton } from '../components/ListSkeleton';
import { LogViewer } from '../components/LogViewer';
import { LoadProblem } from '../components/LoadProblem';
import { NotFound, isNotFound } from '../components/NotFound';
import { Markdown } from '../components/Markdown';
import { PageHeader } from '../components/PageHeader';
import { RelTime } from '../components/RelTime';
import { RiskBadge } from '../components/RiskBadge';
import { RunItem } from '../components/RunItem';
import { Shape } from '../components/Shape';
import { StageTrack } from '../components/StageTrack';
import { StatusPill } from '../components/StatusPill';
import { Table, type Column } from '../components/Table';
import { TaskStory } from '../components/TaskStory';
import { CancelTaskButton, RetryTaskControl } from '../components/TaskActions';
import { formatCost, safeHref, shortSha } from '../lib/format';
import { isPulsing, toneFor } from '../lib/status';
import { elapsedMs, formatDuration, formatRelative, parseTime } from '../lib/time';
import { NO_REASON } from '../lib/taskWhy';
import { axisMinutes } from '../lib/runbar';
import { journeyOf } from '../lib/taskJourney';
import { taskNow } from '../lib/taskNow';
import { taskStory } from '../lib/taskStory';
import { splitAttemptNotes } from '../lib/attemptNotes';
import { useNow } from '../lib/clock';
import { agentLabel } from '../lib/agentLabel';
import { taskSourceLabel } from '../lib/taskSource';
import './TaskDetail.css';

/** One task this one waits for: its title and status, an id chip while it loads, "a deleted task" on a 404. */
function WaitingFor({ id }: { id: string }) {
  const dep = useTask(id);
  const gone = dep.isError && isNotFound(dep.error);
  return (
    <p className="muted">
      Waiting for{' '}
      {dep.data ? (
        <>
          <Link to={`/tasks/${id}`}>{dep.data.task.title}</Link> <StatusPill status={dep.data.task.status} />
        </>
      ) : gone ? (
        'a deleted task'
      ) : (
        <IdChip id={id} />
      )}{' '}
      to merge.
    </p>
  );
}

const TERMINAL_NO_CANCEL = ['done', 'failed', 'cancelled'];
const RETRYABLE = ['blocked', 'failed', 'cancelled'];

export function TaskDetail() {
  const { id = '' } = useParams();
  const detail = useTask(id);
  const pausedProjects = usePausedProjects();
  const canOperate = useCan('operate');
  const deployments = useDeployments(detail.data?.task.project ?? '');
  const now = useNow();

  if (detail.isError && isNotFound(detail.error)) return <NotFound what="task" />;
  if (!detail.data && detail.isError) {
    return <LoadProblem error={detail.error} hasData={false} stale="" missing="Cannot reach onett. This task will load when it answers." onRetry={() => void detail.refetch()} />;
  }
  if (!detail.data) return <ListSkeleton label="Loading task…" rows={3} />;

  const { task, runs, approvals, children } = detail.data;
  const canCancel = !TERMINAL_NO_CANCEL.includes(task.status);
  const canRetry = RETRYABLE.includes(task.status);
  const queuedInPausedProject = task.status === 'queued' && pausedProjects.includes(task.project);
  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const needsYou = task.status === 'blocked' || queuedInPausedProject || pendingApprovals.length > 0;
  const blockedAt = parseTime(task.blocked_at) ?? parseTime(task.updated_at);
  const blockedTitle = blockedAt ? `Blocked ${formatRelative(blockedAt, now)}` : 'Blocked';
  const source = taskSourceLabel(task);
  const { body, notes } = splitAttemptNotes(task.body ?? '');
  const newestFirst = [...notes].reverse();
  const lastAttempt =
    ['queued', 'running', 'review', 'awaiting_approval'].includes(task.status) && task.attempts >= task.max_attempts;
  // The task's deploys, newest first; the newest one says where the release is.
  const mine = (deployments.data ?? []).filter((d) => d.task_id === task.id);
  const newest: Deployment | undefined = [...mine].sort(
    (a, b) => (parseTime(b.started_at)?.getTime() ?? 0) - (parseTime(a.started_at)?.getTime() ?? 0),
  )[0];
  // The list holds the newest 200 deploys; when it is full and this task's is not in it, an older
  // one may exist, so the deploy is unknown and not "none".
  const capped = (deployments.data?.length ?? 0) >= DEPLOYMENT_LIMIT;
  const deploy = deployments.data === undefined || (!newest && capped) ? undefined : (newest ?? null);
  const journey = journeyOf(task, deploy);
  const said = taskNow(task, { paused: queuedInPausedProject, canOperate, verifying: deploy?.state === 'verifying' });
  const story = taskStory({ task, runs, approvals, deployments: mine, sourceText: source.text });
  const actions = (
    <>
      {canCancel ? <CancelTaskButton taskId={task.id} /> : null}
      {canRetry ? <RetryTaskControl taskId={task.id} /> : null}
    </>
  );

  const tone = toneFor('task', task.status);
  // The newest run's output sits beside the story; the Runs list below has every run.
  const newestRun = [...runs].sort((x, y) => (parseTime(y.started_at)?.getTime() ?? 0) - (parseTime(x.started_at)?.getTime() ?? 0))[0];
  const prHref = safeHref(task.pr_url);
  const liveRuns = runs.filter((run) => run.status === 'running' || run.status === 'starting');

  const rolled = releaseFailure(task.blocked_reason);
  // What went wrong, in order: the story's red lines.
  const stopped = story.filter((e) => e.tone === 'danger');
  const choices = canOperate ? (
    <ul className="task-choices">
      <li>
        <RetryTaskControl taskId={task.id} primary />
        <p>
          Puts the task back in the queue with its attempts reset. Reviews of the old attempt that have not finished are cancelled. A note
          you add is given to the next agent.
        </p>
      </li>
      <li>
        <CancelTaskButton taskId={task.id} />
        <p>
          Stops the task: its live runs stop, its pending approvals are rejected and its subtasks are cancelled. You can still retry it
          later.
        </p>
      </li>
    </ul>
  ) : (
    <p className="muted task-needs-note">Only an operator can retry or cancel this task.</p>
  );
  return (
    <div className="task-page">
      <Link className="btn btn-secondary task-back" to="/">
        Inbox
      </Link>
      <div className="task-head">
        <p className={`task-pill tone-${tone}`}>
          <Shape tone={tone} live={isPulsing('task', task.status)} />
          {/* A stopped task's reason is in the card below; the pill only names the state. */}
          {task.status === 'blocked' ? (rolled ? (rolled.rolledBackTo ? 'Rolled back' : 'Release failed') : 'Blocked') : said.now}
        </p>
        <PageHeader title={task.title} />
        <p className="task-meta muted">
          <span>
            {task.project}
            {task.pr_number ? (
              <>
                {' · '}
                {prHref ? (
                  <a href={prHref} target="_blank" rel="noopener noreferrer">
                    PR #{task.pr_number}
                  </a>
                ) : (
                  `PR #${task.pr_number}`
                )}
              </>
            ) : null}
            {' · '}
            {task.risk ? `${task.risk} risk` : 'unrated risk'}
            {task.role ? ` · ${agentLabel(task.role)}` : ''}
          </span>
          {runs.length > 0 ? <Link to={`/chat/task/${task.id}`}>Open conversation</Link> : null}
        </p>
      </div>
      <LoadProblem
        error={detail.error}
        hasData
        stale={
          <>
            Cannot reach onett. Showing this task as of <RelTime value={new Date(detail.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing=""
        onRetry={() => void detail.refetch()}
      />
      {needsYou ? (
        <section className="task-needs" aria-label={task.status === 'blocked' && !canOperate ? 'Waiting on an operator' : 'Needs you'}>
          {task.status === 'blocked' && rolled ? (
            // A failed release gets the card the Inbox shows for it, with this page's timeline.
            <ProblemCard
              problem={{
                kind: 'blocked_tasks',
                project: task.project,
                key: `task:${task.id}`,
                title: task.title,
                detail: task.blocked_detail ?? '',
                count: 1,
                since: task.blocked_at ?? task.updated_at,
                tasks: [{ id: task.id, title: task.title, attempts: task.attempts, max_attempts: task.max_attempts }],
              }}
              now={now}
              heading="h2"
              showTask={false}
              happened={stopped.length > 0 ? <TaskStory entries={stopped} live={false} /> : undefined}
            >
              {choices}
            </ProblemCard>
          ) : task.status === 'blocked' ? (
            <article className="dec tone-danger">
              <header className="dec-head">
                <h2 className="dec-kind">
                  <Shape tone="danger" /> {canOperate ? 'Needs you' : 'Waiting on an operator'}
                </h2>
              </header>
              <BlockedReason title={blockedTitle} detail={task.blocked_detail}>
                {task.blocked_reason || NO_REASON}
              </BlockedReason>
              {choices}
            </article>
          ) : null}
          {queuedInPausedProject ? <Callout tone="muted">This project is paused in onett.yaml, so queued work will not start.</Callout> : null}
          {pendingApprovals.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} showTask={false} heading="h2" />
          ))}
        </section>
      ) : null}
      <section className="task-journey" aria-label="Where this task is">
        <StageTrack key={task.id} journey={journey} variant="full" settled={deployments.data !== undefined || deployments.isError} />
        {said.next ? <p className="task-now">{said.next}</p> : null}
      </section>
      {task.status === 'queued' && task.waiting_on?.length
        ? task.waiting_on.map((depId) => <WaitingFor key={depId} id={depId} />)
        : null}
      <div className="task-cols">
        <Section title="Story" className="task-story task-panel">
          <TaskStory entries={story} live={journey.motion === 'moving'} />
          {deployments.isError ? <p className="muted small">Deploys could not be loaded, so the story may miss them.</p> : null}
        </Section>
        <Section title="Agent output" className="task-log task-panel">
          {newestRun ? (
            <>
              <LogViewer runId={newestRun.id} active={newestRun.status === 'running' || newestRun.status === 'starting'} />
              <p className="small">
                <Link to={`/runs/${newestRun.id}`}>Open this run</Link>
              </p>
            </>
          ) : (
            <p className="muted">{task.status === 'queued' ? 'No agent has run this task yet.' : 'No output: no agent ran this task.'}</p>
          )}
        </Section>
      </div>

      <div className="task-body">
        <div className="task-main">
          {task.status !== 'blocked' && (canCancel || canRetry) ? (
            <Section title="Actions" className="task-actions">
              <div className="page-actions">{actions}</div>
            </Section>
          ) : null}
          {task.status === 'cancelled' || task.status === 'failed' ? (
            <Section title="Stopped" className="task-stopped">
              <StoppedReason task={task} runs={runs} />
            </Section>
          ) : null}

          <div className="task-rest">
            {task.summary ? (
              <Section title="Summary">
                <Markdown text={task.summary} />
              </Section>
            ) : null}
            {notes.length > 0 ? (
              <Section title={`Attempt notes (${notes.length})`} className="task-notes">
                {newestFirst.map((n, i) => (
                  <details key={notes.length - i} className="task-note" open={i === 0}>
                    <summary>{n.title}</summary>
                    {n.text ? <Markdown text={n.text} /> : <p className="muted">Nothing was written under this heading.</p>}
                  </details>
                ))}
              </Section>
            ) : null}
            {body ? (
              <Section title="Body">
                <Markdown text={body} />
              </Section>
            ) : null}
            <Section title="Runs">
              {/* A run that is going now: how long, whether output still flows, and Cancel. */}
              {liveRuns.length > 0 ? (
                <ul className="run-list task-live-runs">
                  {liveRuns.map((run) => (
                    <RunItem key={run.id} run={run} scale={axisMinutes(Math.max(0, ...liveRuns.map((r) => now - (parseTime(r.started_at)?.getTime() ?? now))))} now={now} inLane />
                  ))}
                </ul>
              ) : null}
              <RunsTable runs={runs} status={task.status} />
            </Section>
            {children.length > 0 ? (
              <Section title="Subtasks">
                <Table<Task>
                  columns={[
                    { key: 'status', header: 'Status', cell: (t) => <StatusPill status={t.status} /> },
                    { key: 'title', header: 'Title', wide: true, cell: (t) => <Link to={`/tasks/${t.id}`}>{t.title}</Link> },
                    { key: 'kind', header: 'Kind', cell: (t) => t.kind },
                    { key: 'role', header: 'Role', cell: (t) => agentLabel(t.role) || '—' },
                  ]}
                  rows={children}
                  rowKey={(t) => t.id}
                  empty="No subtasks. Follow-up work the agent splits off appears here."
                />
              </Section>
            ) : null}
          </div>
        </div>

        <dl className="spec-sheet">
          <SpecItem label="Risk">
            <RiskBadge risk={task.risk} />
            {task.risk_reasons && task.risk_reasons.length > 0 ? (
              <ul className="reasons">
                {task.risk_reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : null}
          </SpecItem>
          {task.pr_number ? (
            <SpecItem label="Pull request">
              {safeHref(task.pr_url) ? (
                <a href={safeHref(task.pr_url)} target="_blank" rel="noopener noreferrer">
                  #{task.pr_number}
                </a>
              ) : (
                `#${task.pr_number}`
              )}
              {task.branch ? <div className="mono spec-sub">{task.branch}</div> : null}
            </SpecItem>
          ) : task.branch ? (
            <SpecItem label="Branch">
              <span className="mono">{task.branch}</span>
            </SpecItem>
          ) : null}
          {task.merge_sha ? (
            <SpecItem label="Merge commit">
              <span className="mono">{shortSha(task.merge_sha)}</span>
            </SpecItem>
          ) : null}
          <SpecItem label="Attempts">{`${task.attempts} of ${task.max_attempts}${lastAttempt ? ' · last attempt' : ''}`}</SpecItem>
          <SpecItem label="Project">{task.project}</SpecItem>
          <SpecItem label="Kind">{task.kind}</SpecItem>
          {task.role ? <SpecItem label="Role">{agentLabel(task.role)}</SpecItem> : null}
          <SpecItem label="Source">
            {source.href ? <Link to={source.href}>{source.text}</Link> : source.text}
            {source.ref ? <div className="mono spec-sub">{source.ref}</div> : null}
          </SpecItem>
          {task.parent_id ? (
            <SpecItem label="Parent">
              <Link to={`/tasks/${task.parent_id}`}>
                <IdChip id={task.parent_id} />
              </Link>
            </SpecItem>
          ) : null}
          <SpecItem label="Created">
            <RelTime value={task.created_at} />
          </SpecItem>
          <SpecItem label="Updated">
            <RelTime value={task.updated_at} />
          </SpecItem>
          <SpecItem label="ID">
            <IdChip id={task.id} />
          </SpecItem>
        </dl>
      </div>
    </div>
  );
}

function SpecItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="spec-item">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Section({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={className ? `section ${className}` : 'section'}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** What the empty Runs box says: only a queued task will still be picked up. */
export function runsEmptyText(status: string): string {
  return status === 'queued' ? 'No runs yet. A run starts when the task is picked up.' : 'No agent ran this task.';
}

function RunsTable({ runs, status }: { runs: Run[]; status: string }) {
  const now = useNow();
  // The attempt number counts runs in the order they started, from 1.
  const attempt = new Map(
    [...runs]
      .sort((a, b) => (parseTime(a.started_at)?.getTime() ?? 0) - (parseTime(b.started_at)?.getTime() ?? 0))
      .map((r, i) => [r.id, i + 1]),
  );
  const columns: Column<Run>[] = [
    { key: 'attempt', header: '#', cell: (r) => attempt.get(r.id) ?? '—' },
    { key: 'status', header: 'Status', cell: (r) => <StatusPill kind="run" status={r.status} /> },
    {
      key: 'harness',
      header: 'Harness',
      cell: (r) => (
        <>
          {r.harness}
          {r.model ? ` · ${r.model}` : ''}
        </>
      ),
    },
    { key: 'started', header: 'Started', cell: (r) => <RelTime value={r.started_at} /> },
    {
      key: 'duration',
      header: 'Duration',
      cell: (r) => {
        const start = parseTime(r.started_at);
        if (!start) return '—';
        return formatDuration(elapsedMs(start, parseTime(r.ended_at), now));
      },
    },
    { key: 'cost', header: 'Cost', cell: (r) => formatCost(r.cost_usd, r.cost_estimated) },
    { key: 'link', header: 'Run', cell: (r) => <Link to={`/runs/${r.id}`}><IdChip id={r.id} /></Link> },
  ];
  return <Table columns={columns} rows={runs} rowKey={(r) => r.id} empty={runsEmptyText(status)} />;
}

const CANCELLED_PREFIX = 'cancelled: ';

/** The words of a cancelled task's callout; see StoppedReason. */
export function cancelledText(reason: string | undefined): string {
  const r = (reason ?? '').trim();
  if (r.startsWith(CANCELLED_PREFIX)) {
    const rest = r.slice(CANCELLED_PREFIX.length);
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  }
  return r ? `It was blocked when it was cancelled: ${r}` : NO_REASON;
}

/** Why a task stopped for good: the cancel reason, or the newest run error of a failed task. */
function StoppedReason({ task, runs }: { task: Task; runs: Run[] }) {
  if (task.status === 'cancelled') {
    return (
      <BlockedReason title="Cancelled" tone="muted">
        {cancelledText(task.blocked_reason)}
      </BlockedReason>
    );
  }
  const newest = [...runs]
    .sort((a, b) => (parseTime(b.started_at)?.getTime() ?? 0) - (parseTime(a.started_at)?.getTime() ?? 0))
    .find((r) => r.error?.trim());
  return <BlockedReason title="Failed">{newest?.error?.trim() || NO_REASON}</BlockedReason>;
}
