// "Moving by itself" on the Inbox: who is working, grouped by project, with the live runs and the
// tasks that are moving. Nothing here needs the owner, so it stays below the decisions.
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from '../auth';
import { deployStopped, deployWords, latestDeploys } from '../lib/boardDeploy';
import { cx } from '../lib/format';
import { movingGroups } from '../lib/lanes';
import type { LineToken } from '../lib/line';
import { axisMinutes } from '../lib/runbar';
import { parseTime } from '../lib/time';
import { DEPLOYMENT_LIMIT, useDeployments } from '../queries';
import type { Deployment, ProjectView, Run } from '../types';
import { RelTime } from './RelTime';
import { RunItem } from './RunItem';
import { Shape } from './Shape';
import './MovingList.css';

interface Props { projects: ProjectView[] | undefined; tokens: LineToken[]; runs: Run[]; now: number; showProjectAction: boolean }

export function MovingList({ projects, tokens, runs, now, showProjectAction }: Props) {
  const deployments = useDeployments('');
  const latest = latestDeploys(deployments.data ?? []);
  // Only a loaded list shorter than the limit can say a project never deployed.
  const allDeploys = deployments.isSuccess && deployments.data.length < DEPLOYMENT_LIMIT;
  const owner = useCan('administer');
  const m = movingGroups(projects ?? [], tokens, runs);
  const longest = Math.max(0, ...runs.map((r) => now - (parseTime(r.started_at)?.getTime() ?? now)));
  const scale = axisMinutes(longest);

  return (
    <section className="mv" aria-labelledby="moving-h">
      <h2 id="moving-h">Moving by itself <span className="count">{m.count}</span></h2>
      {projects === undefined ? null : projects.length === 0 ? (
        <div className="empty mv-empty">
          <p>{owner ? 'Project activity appears here after you add a project.' : 'Project activity appears here after an owner adds a project.'}</p>
          {owner && showProjectAction ? <Link className="btn btn-primary" to="/projects?add=1">Add a project</Link> : null}
        </div>
      ) : (
        <>
          {m.groups.map((g) => (
            <div key={g.name} className="mv-group">
              <h3 className="mv-project">
                <Link to={`/tasks?project=${encodeURIComponent(g.name)}`}>{g.name}</Link>
                <ProjectNote project={g.project} last={latest.get(g.name)} allDeploys={allDeploys} />
              </h3>
              {g.runs.length ? (
                <ul className="run-list">
                  {g.runs.map((run) => <RunItem key={run.id} run={run} scale={scale} now={now} inLane />)}
                </ul>
              ) : null}
              {g.tasks.length ? (
                <ul className="mv-rows">
                  {g.tasks.map((t) => (
                    <li key={t.id}>
                      <Link className={cx('mv-row', `tone-${t.tone}`)} to={`/tasks/${t.id}`}>
                        <Shape tone={t.tone} />
                        <span className="t">{t.title}</span>
                        <span className="s">{t.words}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              {g.queued > 0 ? (
                <p className="mv-queued">
                  <Link to={`/tasks?project=${encodeURIComponent(g.name)}&status=queued`}>{g.queued} queued</Link>
                </p>
              ) : null}
            </div>
          ))}
          {m.loose.length ? (
            <div className="mv-group">
              <h3 className="mv-project">No project <span className="mv-note">runs that belong to no project</span></h3>
              <ul className="run-list">
                {m.loose.map((run) => <RunItem key={run.id} run={run} scale={scale} now={now} />)}
              </ul>
            </div>
          ) : null}
          {m.groups.length === 0 && m.loose.length === 0 ? <p className="mv-idle">Nothing is running or queued.</p> : null}
          {m.quiet.length ? (
            <p className="mv-quiet">
              <b>Quiet:</b>{' '}
              {m.quiet.map((project, index) => (
                <Fragment key={project.name}>
                  {index > 0 ? ', ' : null}
                  <Link to={`/tasks?project=${encodeURIComponent(project.name)}`}>{project.name}</Link>
                </Fragment>
              ))}
              {' · no work in flight'}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

/** "paused · Deployed 3m ago", or why there is no deploy. Empty when there is nothing to say. */
function ProjectNote({ project, last, allDeploys }: { project: ProjectView; last: Deployment | undefined; allDeploys: boolean }) {
  const parts: React.ReactNode[] = [];
  if (project.paused) parts.push('paused');
  if (!last) {
    if (!project.deploy) parts.push('No deployer');
    else if (allDeploys) parts.push('No deploys yet');
  } else {
    parts.push(
      <>
        <span className={deployStopped(last.state) ? 'tone-danger' : undefined}>{deployWords(last.state)}</span>
        {' · '}
        <RelTime value={last.updated_at} />
      </>,
    );
  }
  if (parts.length === 0) return null;
  return (
    <span className="mv-note">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? ' · ' : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
