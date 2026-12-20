import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from '../auth';
import { DEPLOYMENT_LIMIT, useDeleteProject, useDeployments, useLoops, useProjects, useSetProjectPaused } from '../queries';
import { useParamState } from '../useParamState';
import { AddProjectDialog } from '../components/AddProjectDialog';
import { Button } from '../components/Button';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { ListSkeleton } from '../components/ListSkeleton';
import { LoadProblem } from '../components/LoadProblem';
import { PageHeader } from '../components/PageHeader';
import { RelTime } from '../components/RelTime';
import { StatusPill } from '../components/StatusPill';
import { cx } from '../lib/format';
import { projectLamp, type Lamp } from '../lib/lamp';
import { lastDeploys, loopSummary, repoUrl } from '../lib/projects';
import type { Tone } from '../lib/status';
import type { Deployment, LoopView, ProjectCounts, ProjectView } from '../types';
import '../pages/work.css';
import './Projects.css';

/** The task counts on a row, in the order the factory moves work through them. */
const COUNTS: { key: keyof ProjectCounts; label: string; status: string; tone?: Tone }[] = [
  { key: 'queued', label: 'queued', status: 'queued' },
  { key: 'running', label: 'running', status: 'running' },
  { key: 'review', label: 'review', status: 'review' },
  { key: 'awaiting_approval', label: 'needs you', status: 'awaiting_approval', tone: 'accent' },
  { key: 'blocked', label: 'blocked', status: 'blocked', tone: 'danger' },
];

const TONE: Record<Lamp, Tone> = { run: 'info', call: 'accent', stop: 'danger', off: 'muted' };

export function Projects() {
  const projects = useProjects();
  const loops = useLoops();
  const deployments = useDeployments('');
  const last = useMemo(() => lastDeploys(deployments.data ?? []), [deployments.data]);
  const canAdminister = useCan('administer');
  // ?add=1 opens the dialog, so the setup checklist and the config page can link straight to it.
  const [adding, setAdding] = useParamState('add');

  return (
    <>
      <PageHeader
        title="Projects"
        actions={
          canAdminister ? (
            <Button variant="primary" onClick={() => setAdding('1')}>
              Add project
            </Button>
          ) : undefined
        }
      />
      {canAdminister ? (
        <AddProjectDialog open={adding === '1'} onClose={() => setAdding('')} existing={(projects.data ?? []).map((p) => p.name)} />
      ) : null}
      <LoadProblem
        error={projects.error}
        hasData={projects.data !== undefined}
        stale={
          <>
            Cannot reach onett. Showing the projects from <RelTime value={new Date(projects.dataUpdatedAt).toISOString()} />.
          </>
        }
        missing="Cannot reach onett. Projects will appear when it answers."
        onRetry={() => void projects.refetch()}
      />
      <ErrorLine error={loops.error} />
      {projects.isPending ? <ListSkeleton label="Loading projects…" rows={2} /> : null}
      {projects.data?.length === 0 ? (
        <Empty>
          No projects yet. A project is a repository onett works on.{' '}
          {canAdminister ? (
            <button type="button" className="link-button" onClick={() => setAdding('1')}>
              Add the first one
            </button>
          ) : (
            'An owner can add one.'
          )}
        </Empty>
      ) : null}
      <div className="projects-list">
        {projects.data?.map((project) => (
          <ProjectRow
            key={project.name}
            project={project}
            loops={(loops.data ?? []).filter((loop) => loop.project === project.name)}
            canAdminister={canAdminister}
            deploy={
              deployments.data === undefined
                ? deployments.isError
                  ? 'unknown'
                  : 'loading'
                : (last.get(project.name) ?? (deployments.data.length >= DEPLOYMENT_LIMIT ? 'unknown' : null))
            }
          />
        ))}
      </div>
    </>
  );
}

/**
 * One project as a full-width row. Every row has the same columns, so projects compare by eye:
 * who it is and how it is, its tasks by status, its facts, its controls.
 */
function ProjectRow({
  project,
  loops,
  canAdminister,
  deploy,
}: {
  project: ProjectView;
  loops: LoopView[];
  canAdminister: boolean;
  deploy: Deployment | null | 'loading' | 'unknown';
}) {
  const lamp = projectLamp(project);
  const url = repoUrl(project.repo);
  const observers = (project.observe ?? []).map((o) => o.name);
  const loopInfo = loopSummary(loops);

  const facts = [
    project.default_branch || null,
    project.deploy ? `deploys with ${project.deploy.type}` : null,
    observers.length === 0 ? 'no observers' : `${observers.length} observer${observers.length === 1 ? '' : 's'}`,
  ]
    .filter(Boolean)
    .join(' · ');

  let deployCell;
  if (!project.deploy) {
    deployCell = 'No deployer';
  } else if (deploy === 'loading') {
    deployCell = '…';
  } else if (deploy === 'unknown') {
    deployCell = 'not available';
  } else if (deploy === null) {
    deployCell = 'None recorded';
  } else {
    deployCell = (
      <>
        <StatusPill kind="deploy" status={deploy.state} /> <RelTime value={deploy.updated_at} /> ·{' '}
        <Link to={`/deploys?project=${encodeURIComponent(project.name)}`}>Deploys</Link>
      </>
    );
  }

  return (
    <article className={cx('project-row', 'fx-enter', project.paused && 'is-paused')} aria-label={project.name}>
      <div className="project-id">
        <h2 className="project-name">{project.name}</h2>
        {project.repo ? (
          url ? (
            <a className="project-repo" href={url} target="_blank" rel="noopener noreferrer">
              {project.repo}
            </a>
          ) : (
            <span className="project-repo">{project.repo}</span>
          )
        ) : null}
        <span className={cx('pill', `tone-${TONE[lamp.lamp]}`, 'project-state')}>
          <span className={cx('dot', lamp.lamp === 'run' && (project.counts?.running ?? 0) > 0 && 'pulse')} aria-hidden="true" />
          {lamp.label}
        </span>
      </div>

      <ul className="project-counts" aria-label="Tasks by status">
        {COUNTS.map((count) => {
          const n = project.counts?.[count.key] ?? 0;
          const cells = (
            <>
              <span className="project-count-n">{n}</span>
              <span className="project-count-label">{count.label}</span>
            </>
          );
          if (n === 0) {
            return (
              <li key={count.key}>
                <span className="project-count is-zero">{cells}</span>
              </li>
            );
          }
          const to = `/tasks?${new URLSearchParams({ project: project.name, status: count.status })}`;
          return (
            <li key={count.key}>
              <Link to={to} className={cx('project-count', count.tone && `tone-${count.tone}`)}>
                {cells}
              </Link>
            </li>
          );
        })}
      </ul>

      <dl className="project-facts">
        <div className="work-fact">
          <dt>Last deploy</dt>
          <dd>{deployCell}</dd>
        </div>
        <div className="work-fact">
          <dt>Loops</dt>
          <dd>
            {loops.length === 0 ? (
              'no loops'
            ) : (
              <>
                <Link to="/loops">Loops</Link>: {loopInfo.on} on, {loopInfo.off} off
                {loopInfo.failing.length > 0 ? (
                  <>
                    {' · '}
                    <span
                      className="danger-text"
                      title={loopInfo.failing.map((l) => `${l.name}: ${l.last_error}`).join('\n')}
                    >
                      {loopInfo.failing.map((l) => l.name).join(', ')} failing
                    </span>
                  </>
                ) : null}
              </>
            )}
          </dd>
        </div>
        <div className="work-fact">
          <dt>Setup</dt>
          <dd>{facts}</dd>
        </div>
      </dl>

      <div className="project-actions">
        <PauseControl project={project} />
        {canAdminister ? <OwnerControls project={project} /> : null}
      </div>
    </article>
  );
}

/** The pause toggle. A project paused in onett.yaml can only be resumed by editing that file. */
function PauseControl({ project }: { project: ProjectView }) {
  const toggle = useSetProjectPaused();
  const mine = toggle.variables?.name === project.name;
  const pending = toggle.isPending && mine;
  const canOperate = useCan('operate');

  let control;
  if (project.paused_by === 'config') {
    control = <span className="muted small sheet-config-pause">Paused in onett.yaml</span>;
  } else if (!canOperate) {
    control = <span className="muted small">{project.paused ? 'Paused' : 'Running'}</span>;
  } else if (project.paused) {
    control = (
      <Button variant="secondary" disabled={pending} onClick={() => toggle.mutate({ name: project.name, pause: false })}>
        Resume
      </Button>
    );
  } else {
    control = (
      <Button variant="secondary" disabled={pending} onClick={() => toggle.mutate({ name: project.name, pause: true })}>
        Pause
      </Button>
    );
  }

  return (
    <div className="project-pause">
      {control}
      {mine ? <ErrorLine error={toggle.error} /> : null}
    </div>
  );
}

/** Owner-only controls: edit the project's settings in the Config page, or remove it. */
function OwnerControls({ project }: { project: ProjectView }) {
  const remove = useDeleteProject();
  const busy = (project.counts?.queued ?? 0) + (project.counts?.running ?? 0) > 0;

  const onRemove = () => {
    const warning = busy
      ? `Remove project ${project.name}? It has queued or running tasks, which will be left behind.`
      : `Remove project ${project.name}?`;
    if (!window.confirm(`${warning}\n\nThis deletes its block from onett.yaml. No files on disk are deleted.`)) return;
    remove.mutate({ name: project.name, force: busy });
  };

  return (
    <div className="project-owner row-actions">
      <Link className="btn btn-secondary" to={`/config?section=projects&entry=${encodeURIComponent(project.name)}`}>
        Edit settings
      </Link>
      <Button variant="danger" disabled={remove.isPending} onClick={onRemove}>
        Remove
      </Button>
      <ErrorLine error={remove.error} />
    </div>
  );
}
