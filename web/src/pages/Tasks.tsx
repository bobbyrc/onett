import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Task, TaskKind } from '../types';
import { useCan } from '../auth';
import { usePausedProjects, useTasks } from '../queries';
import { useParamState } from '../useParamState';
import { Button } from '../components/Button';
import { Empty } from '../components/Empty';
import { Field } from '../components/Field';
import { ListSkeleton } from '../components/ListSkeleton';
import { LoadProblem } from '../components/LoadProblem';
import { NewTaskModal } from '../components/NewTaskModal';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { RiskBadge } from '../components/RiskBadge';
import { StageTrack } from '../components/StageTrack';
import { StateMark } from '../components/StateMark';
import { StatusPill } from '../components/StatusPill';
import { Table, type Column } from '../components/Table';
import { cx, safeHref } from '../lib/format';
import { groupTasks, queueLabel, type TaskGroupKey } from '../lib/taskGroups';
import { agentLabel } from '../lib/agentLabel';
import { taskSourceLabel } from '../lib/taskSource';
import { journeyOf } from '../lib/taskJourney';
import type { Tone } from '../lib/status';
import { IdChip } from '../components/IdChip';
import { clipTitle, taskWhy, waitsFor } from '../lib/taskWhy';
import './Tasks.css';
import './work.css';

/** The statuses shown by default: everything the factory is still moving. */
const ACTIVE = ['queued', 'running', 'review', 'awaiting_approval', 'merged', 'deploying', 'blocked'];
const STATUSES = [...ACTIVE, 'done', 'failed', 'cancelled'];
const KINDS: TaskKind[] = ['feature', 'bugfix', 'issue', 'incident', 'review', 'chore', 'improve', 'question'];

/** The jump row over the groups: each group's shape and what its count says. */
const FLOW: Record<TaskGroupKey, { tone: Tone; word: (n: number) => string }> = {
  needs_you: { tone: 'accent', word: (n) => (n === 1 ? 'needs you' : 'need you') },
  running: { tone: 'info', word: () => 'running' },
  in_progress: { tone: 'info', word: () => 'in review, CI or deploy' },
  queued: { tone: 'muted', word: () => 'queued' },
  waiting: { tone: 'muted', word: () => 'waiting on other tasks' },
  finished: { tone: 'ok', word: () => 'finished' },
};

/** Queued work in a paused project is not started, so the table says why next to the status. */
function makeColumns(paused: string[], titles: ReadonlyMap<string, string>): Column<Task>[] {
  // Every section is its own table; the set widths make their columns line up down the page.
  return [
    {
      key: 'status',
      header: 'Status',
      width: 10.5,
      cell: (t) => (
        <>
          <StatusPill status={t.status} />
          {t.status === 'queued' && queueLabel(t) ? <span className="small"> {queueLabel(t)}</span> : null}
          {t.status === 'queued' && paused.includes(t.project) ? <span className="muted small"> project paused</span> : null}
        </>
      ),
    },
    {
      key: 'title',
      header: 'Task',
      wide: true,
      cell: (t) => {
        const source = taskSourceLabel(t);
        const why = taskWhy(t);
        const waits = waitsFor(t, titles);
        const role = agentLabel(t.role);
        return (
          <div className="cell-stack">
            <Link to={`/tasks/${t.id}`}>{t.title}</Link>
            <div className="muted small">
              <span className="tag">{t.kind}</span> {source.href ? <Link to={source.href}>{source.text}</Link> : source.text}
              {source.ref ? ` · ${source.ref}` : ''}
              {role ? ` · ${role}` : ''}
            </div>
            {why ? (
              <div className={cx('work-why', t.status === 'blocked' ? 'tone-danger' : 'tone-accent')} title={why}>
                {why}
              </div>
            ) : null}
            {waits ? (
              <div className="work-why">
                Waits for{' '}
                {waits.title ? (
                  <Link to={`/tasks/${waits.id}`} title={waits.title}>
                    {clipTitle(waits.title)}
                  </Link>
                ) : (
                  <>
                    task <IdChip id={waits.id} />
                  </>
                )}
                {waits.more > 0 ? ` and ${waits.more} more` : ''} to merge.
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'stage',
      header: 'Stage',
      width: 12,
      cell: (t) => {
        const journey = journeyOf(t);
        return (
          <div className="task-stage">
            <StageTrack journey={journey} variant="mini" />
            <span className="task-stage-where">
              {journey.where}
              {t.attempts > 1 ? ` · attempt ${t.attempts} of ${t.max_attempts}` : ''}
            </span>
          </div>
        );
      },
    },
    { key: 'project', header: 'Project', width: 7, cell: (t) => t.project },
    { key: 'risk', header: 'Risk', width: 5.5, cell: (t) => <RiskBadge risk={t.risk} /> },
    {
      key: 'pr',
      header: 'PR',
      width: 4,
      cell: (t) =>
        t.pr_number ? (
          safeHref(t.pr_url) ? (
            <a href={safeHref(t.pr_url)} target="_blank" rel="noopener noreferrer">
              #{t.pr_number}
            </a>
          ) : (
            `#${t.pr_number}`
          )
        ) : (
          '—'
        ),
    },
    { key: 'updated', header: 'Updated', width: 7, cell: (t) => <RelTime value={t.updated_at} /> },
  ];
}

export function Tasks() {
  const [params, setParams] = useSearchParams();
  const [project, setProject] = useParamState('project');
  const [kind, setKind] = useParamState('kind');
  const [search, setSearch] = useParamState('q');
  const [sort, setSort] = useParamState('sort');
  // ?new=1 opens the New task dialog, so the Projects page can start one with ?project= preselected.
  const [creating, setCreating] = useParamState('new');
  const canOperate = useCan('operate');

  // An absent status param means the default active set; an empty one means every status.
  const statusParam = params.get('status');
  const selected = statusParam === null ? ACTIVE : statusParam.split(',').filter(Boolean);
  const setSelected = (next: string[]) =>
    setParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        copy.set('status', next.join(','));
        return copy;
      },
      { replace: true },
    );
  const toggleStatus = (status: string) =>
    setSelected(selected.includes(status) ? selected.filter((s) => s !== status) : [...selected, status]);
  const isActiveSet = selected.length === ACTIVE.length && ACTIVE.every((s) => selected.includes(s));

  // Exactly the active set means the "active" preset is on; only that chip is then highlighted.
  const paused = usePausedProjects();

  const tasks = useTasks({
    project,
    kind,
    status: selected.join(','),
    sort: sort === 'created' ? 'created' : '',
    limit: 200,
  });

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (tasks.data ?? []).filter((t) => needle === '' || t.title.toLowerCase().includes(needle));
  }, [tasks.data, search]);

  // Titles of the loaded rows, to name the task a waiting row waits for.
  const titles = useMemo(() => new Map((tasks.data ?? []).map((t) => [t.id, t.title])), [tasks.data]);
  const columns = useMemo(() => makeColumns(paused, titles), [paused, titles]);

  const groups = useMemo(() => (sort === 'created' ? [] : groupTasks(rows)), [rows, sort]);
  const loaded = tasks.data !== undefined;
  const filtered = project !== '' || kind !== '' || search !== '' || sort !== '' || statusParam !== null;
  const clear = () => setParams({}, { replace: true });
  const emptyNode = filtered ? (
    <>
      No tasks match these filters.{' '}
      <button type="button" className="link-button" onClick={clear}>
        Clear filters
      </button>
    </>
  ) : (
    <>
      No task is in flight. {canOperate ? 'Create one with New task, or ask ' : 'Ask '}for work in <Link to="/chat">Chat</Link>. Finished
      tasks are behind the done, failed and cancelled chips.
    </>
  );

  const jumpTo = (key: TaskGroupKey) => {
    const el = document.getElementById(`tasks-${key}`);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView?.({ block: 'start' });
    el?.querySelector<HTMLElement>('h2, summary')?.focus({ preventScroll: true });
  };

  return (
    <>
      <PageHeader
        title="Tasks"
        actions={canOperate ? <Button variant="primary" onClick={() => setCreating('1')}>New task</Button> : undefined}
      />
      <div className="filter-bar">
        <ProjectSelect value={project} onChange={setProject} />
        <Field label="Kind">
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">All kinds</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Order">
          <select value={sort === 'created' ? 'created' : ''} onChange={(event) => setSort(event.target.value)}>
            <option value="">Pickup order</option>
            <option value="created">Newest created</option>
          </select>
        </Field>
        <Field label="Search titles">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </Field>
        {filtered ? (
          <button type="button" className="link-button tasks-clear" onClick={clear}>
            Clear filters
          </button>
        ) : null}
      </div>
      <div className="chip-row work-scroll-row" role="group" aria-label="Status filter">
        <button type="button" className={cx('chip', isActiveSet && 'chip-on')} aria-pressed={isActiveSet} onClick={() => setSelected(ACTIVE)}>
          active
        </button>
        {STATUSES.map((status) => {
          // While the active preset is on, a member chip is not highlighted; clicking it selects only that status.
          const on = !isActiveSet && selected.includes(status);
          const onClick = () => (isActiveSet ? setSelected([status]) : toggleStatus(status));
          return (
            <button key={status} type="button" className={cx('chip', on && 'chip-on')} aria-pressed={on} onClick={onClick}>
              {status.replace(/_/g, ' ')}
            </button>
          );
        })}
      </div>
      <LoadProblem
        error={tasks.error}
        hasData={loaded}
        stale={
          <>
            Cannot reach onett. Showing the list from <RelTime value={new Date(tasks.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing="Cannot reach onett. Tasks will appear when it answers."
        onRetry={() => void tasks.refetch()}
      />
      {tasks.isPending ? <ListSkeleton label="Loading tasks…" rows={5} /> : null}
      {loaded && sort !== 'created' && groups.length > 1 ? (
        <nav className="tasks-flow work-scroll-row" aria-label="Jump to a group">
          {groups.map((g) => (
            <button key={g.key} type="button" className={cx('tasks-flow-item', `tone-${FLOW[g.key].tone}`)} onClick={() => jumpTo(g.key)}>
              <StateMark tone={FLOW[g.key].tone} />
              <strong>{g.tasks.length}</strong>
              <span>{FLOW[g.key].word(g.tasks.length)}</span>
            </button>
          ))}
        </nav>
      ) : null}
      {loaded && sort === 'created' ? (
        <div className="work-rows">
          <Table columns={columns} rows={rows} rowKey={(t) => t.id} empty={emptyNode} />
        </div>
      ) : null}
      {loaded && sort !== 'created' && groups.length === 0 ? <Empty>{emptyNode}</Empty> : null}
      {loaded && sort !== 'created'
        ? groups.map((g) =>
            g.key === 'finished' ? (
              <details key={g.key} id={`tasks-${g.key}`} className="section work-rows tasks-group">
                <summary className="work-head">
                  {g.label} <span className="work-count">{g.tasks.length}</span>
                </summary>
                <Table columns={columns} rows={g.tasks} rowKey={(t) => t.id} empty={emptyNode} />
              </details>
            ) : (
              <section key={g.key} id={`tasks-${g.key}`} className="section work-rows tasks-group" aria-label={g.label}>
                <h2 className="work-head" tabIndex={-1}>
                  {g.label} <span className="work-count">{g.tasks.length}</span>
                </h2>
                <Table columns={columns} rows={g.tasks} rowKey={(t) => t.id} empty={emptyNode} />
              </section>
            ),
          )
        : null}
      <NewTaskModal open={creating === '1'} onClose={() => setCreating('')} defaultProject={project} />
    </>
  );
}
