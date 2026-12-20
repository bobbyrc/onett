import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Deployment } from '../types';
import { DEPLOYMENT_LIMIT, useDeploymentsPage } from '../queries';
import { useParamState } from '../useParamState';
import { Button } from '../components/Button';
import { ApiError } from '../api';
import { isUnreachable } from '../lib/verdict';
import { Modal } from '../components/Modal';
import { useMe } from '../auth';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { StatusPill } from '../components/StatusPill';
import { safeHref, cx, shortSha } from '../lib/format';
import { useNow } from '../lib/clock';
import { useChanged } from '../lib/useChanged';
import { deployStopped } from '../lib/boardDeploy';
import { deployJourney, deployVerdict, flightWords, inFlight, tookWords } from '../lib/deployJourney';
import { toneFor } from '../lib/status';
import { Clamped } from '../components/BlockedReason';
import { Empty } from '../components/Empty';
import { FilterChips } from '../components/ops/FilterChips';
import { LoadProblem } from '../components/ops/LoadProblem';
import { Skeleton } from '../components/ops/Skeleton';
import { Track } from '../components/ops/Track';
import { Verdict } from '../components/ops/Verdict';
import './Deploys.css';

export function Deploys() {
  const [project, setProject] = useParamState('project');
  const me = useMe();
  const account = me?.username ?? '';
  const deployments = useDeploymentsPage(project, account);
  const [open, setOpen] = useState<Deployment | null>(null);
  const denied = deployments.sessionDenied;
  const discarded = deployments.data?.kind === 'denied';
  const superseded = deployments.data?.kind === 'superseded';
  const rows = deployments.data?.kind === 'rows' ? deployments.data.rows : undefined;
  const paused = deployments.fetchStatus === 'paused';
  const recoverableError = deployments.isError || paused || superseded;
  const canShowRows = rows !== undefined && !discarded && !denied && !(deployments.error instanceof ApiError && deployments.error.status === 401);

  useEffect(() => {
    if (denied || discarded) setOpen(null);
  }, [denied, discarded]);

  const [state, setState] = useParamState('state');   // '' (all) | 'flight' | 'stopped'
  const now = useNow();
  const marks = useChanged(rows, (d) => d.id, (d) => d.state, project);

  const loading = (deployments.isPending || (deployments.isFetching && discarded)) && !paused && !denied;
  const is401 = deployments.error instanceof ApiError && deployments.error.status === 401;
  const showProblem = !denied && recoverableError && !is401;
  const showList = canShowRows && (!recoverableError || (rows !== undefined && rows.length > 0));
  const all = showList && rows ? rows : [];
  const flight = all.filter((d) => inFlight(d.state));
  const settled = all.filter((d) => !inFlight(d.state));
  const stoppedRows = settled.filter((d) => deployStopped(d.state));
  const shownFlight = state === 'stopped' ? [] : flight;
  const shownSettled = state === 'flight' ? [] : state === 'stopped' ? stoppedRows : settled;

  const verdict = deployVerdict(all, all.length === DEPLOYMENT_LIMIT);

  const url = (d: Deployment) =>
    safeHref(d.url) ? (
      <a className="deploy-url" href={safeHref(d.url)} target="_blank" rel="noopener noreferrer">
        {d.url}
      </a>
    ) : null;

  const destinations = (d: Deployment) =>
    d.log || d.incident_task_id || d.task_id ? (
      <div className="deploy-destinations">
        {d.log ? <Button onClick={() => setOpen(d)}>View release log</Button> : null}
        {d.incident_task_id ? <Link to={`/tasks/${d.incident_task_id}`}>Open incident task</Link> : null}
        {d.task_id ? <Link to={`/tasks/${d.task_id}`}>Open merged task</Link> : null}
      </div>
    ) : null;

  return (
    <>
      <PageHeader title="Deploys" />
      <div className="ops-filters">
        <div className="filter-bar">
          <ProjectSelect value={project} onChange={setProject} showLoadError />
        </div>
        {showList && rows && rows.length > 0 ? (
          <FilterChips
            label="Show"
            value={state}
            onChange={setState}
            choices={[
              { value: '', label: 'All', count: all.length },
              { value: 'flight', label: 'In flight', count: flight.length },
              { value: 'stopped', label: 'Failed or rolled back', count: stoppedRows.length },
            ]}
          />
        ) : null}
      </div>
      {loading ? <Skeleton what="deploys" lead={1} /> : null}
      {denied ? (
        <Empty>You don’t have access to deploys.</Empty>
      ) : showProblem ? (
        <LoadProblem
          what="deploys"
          error={deployments.error}
          unreachable={paused || (isUnreachable(deployments.error) && !(deployments.error instanceof ApiError))}
          stale={
            canShowRows && rows && rows.length > 0 ? (
              <>
                Showing the last loaded results. <span>Loaded <RelTime value={new Date(deployments.dataUpdatedAt).toISOString()} />.</span>
              </>
            ) : undefined
          }
          onRetry={() => void deployments.refetch()}
        />
      ) : null}
      {showList ? (
        all.length === 0 ? (
          <Empty>
            {project ? (
              <>No deploys recorded for this project. <Button onClick={() => setProject('')}>Show all projects</Button></>
            ) : (
              <>No deploys recorded yet.<span> A release is listed here when onett deploys a merged task.</span></>
            )}
          </Empty>
        ) : (
          <>
            <Verdict tone={verdict.tone} live={verdict.live} main={verdict.main} rest={verdict.rest} />
            {shownFlight.length > 0 ? (
              <section aria-label="In flight">
                <ul className="deploy-flight">
                  {shownFlight.map((d) => (
                    <li key={d.id} className={cx('deploy-flight-row', marks.entered.has(d.id) && 'fx-enter')}>
                      <div className="deploy-flight-id">
                        <span className="ops-name">{d.project}</span>
                        <span className="mono deploy-ref" title={d.ref}>{shortSha(d.ref)}</span>
                        {url(d)}
                      </div>
                      <Track steps={deployJourney(d)} label={`Stages of release ${shortSha(d.ref)}`} />
                      <div className="deploy-flight-now">
                        <StatusPill kind="deploy" status={d.state} />
                        <p className="ops-sub">{flightWords(d, now)}</p>
                        {d.notes ? <Clamped text={d.notes} className="ops-long" more="Show more" less="Show less" /> : null}
                        {destinations(d)}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {shownSettled.length > 0 ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Release</th>
                      <th scope="col" className="cell-wide">Outcome</th>
                      <th scope="col">Started</th>
                      <th scope="col" className="ops-num">Took</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownSettled.map((d) => {
                      const hasFailure = deployStopped(d.state);
                      return (
                        <tr key={d.id} className={marks.entered.has(d.id) ? 'fx-enter' : undefined}>
                          <td data-label="Release">
                            <span className="ops-name">{d.project}</span>
                            <span className="mono deploy-ref" title={d.ref}>{shortSha(d.ref)}</span>
                            {url(d)}
                          </td>
                          <td data-label="Outcome" className="cell-wide ops-cell-stack">
                            <div className="deploy-outcome">
                              <span className={cx('ops-attn', `tone-${toneFor('deploy', d.state)}`, (marks.changed.has(d.id) || marks.entered.has(d.id)) && 'fx-attention')}>
                                <StatusPill kind="deploy" status={d.state} />
                              </span>
                              {hasFailure ? <Track small steps={deployJourney(d)} label={`Where release ${shortSha(d.ref)} stopped`} /> : null}
                              {d.state === 'rolled_back' ? <p>Previous release restored.</p> : null}
                              {d.notes ? <Clamped text={d.notes} className="ops-long" more="Show more" less="Show less" /> : hasFailure ? <p className="muted">No failure details recorded.</p> : null}
                              {destinations(d)}
                              {hasFailure && !d.log && !d.task_id && !d.incident_task_id ? <p className="muted">No linked task or release log recorded.</p> : null}
                            </div>
                          </td>
                          <td data-label="Started"><RelTime value={d.started_at} /></td>
                          <td data-label="Took" className="ops-num">{tookWords(d)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            {state !== '' && shownFlight.length === 0 && shownSettled.length === 0 ? (
              <Empty>
                {state === 'flight' ? 'No releases in flight.' : 'No failed or rolled back releases.'} <Button onClick={() => setState('')}>Show all releases</Button>
              </Empty>
            ) : null}
          </>
        )
      ) : null}
      <Modal wide open={open !== null && !denied} title={open ? `Release ${shortSha(open.ref)} log` : ''} onClose={() => setOpen(null)}>
        <pre className="json">{open?.log}</pre>
      </Modal>
    </>
  );
}
