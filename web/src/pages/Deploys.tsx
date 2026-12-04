import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Deployment } from '../types';
import { useDeployments } from '../queries';
import { useParamState } from '../useParamState';
import { Button } from '../components/Button';
import { ErrorLine } from '../components/ErrorLine';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { StatusPill } from '../components/StatusPill';
import { Table, type Column } from '../components/Table';
import { safeHref, shortSha } from '../lib/format';
import './Deploys.css';

export function Deploys() {
  const [project, setProject] = useParamState('project');
  const deployments = useDeployments(project);
  const [open, setOpen] = useState<Deployment | null>(null);

  const columns: Column<Deployment>[] = [
    { key: 'project', header: 'Project', cell: (d) => d.project },
    { key: 'ref', header: 'Ref', cell: (d) => <span className="mono" title={d.ref}>{shortSha(d.ref)}</span> },
    { key: 'state', header: 'Outcome', wide: true, cell: (d) => {
      const hasFailure = d.state === 'failed' || d.state === 'rolled_back';
      return (
        <div className="deploy-outcome">
          <StatusPill kind="deploy" status={d.state} />
          {d.state === 'rolled_back' ? <p>Previous release restored.</p> : null}
          {d.notes ? <p className="cell-note muted">{d.notes}</p> : hasFailure ? <p className="muted">No failure details recorded.</p> : null}
          <div className="deploy-destinations">
            {d.log ? <Button onClick={() => setOpen(d)}>View release log</Button> : null}
            {d.incident_task_id ? <Link to={`/tasks/${d.incident_task_id}`}>Open incident task</Link> : null}
            {d.task_id ? <Link to={`/tasks/${d.task_id}`}>Open merged task</Link> : null}
          </div>
          {hasFailure && !d.log && !d.task_id && !d.incident_task_id ? <p className="muted">No linked task or release log recorded.</p> : null}
        </div>
      );
    },
    },
    {
      key: 'url',
      header: 'URL',
      wide: true,
      cell: (d) =>
        safeHref(d.url) ? (
          <a href={safeHref(d.url)} target="_blank" rel="noopener noreferrer">
            {d.url}
          </a>
        ) : (
          '—'
        ),
    },
    { key: 'started', header: 'Started', cell: (d) => <RelTime value={d.started_at} /> },
    { key: 'updated', header: 'Updated', cell: (d) => <RelTime value={d.updated_at} /> },
  ];

  return (
    <>
      <PageHeader title="Deploys" />
      <div className="filter-bar">
        <ProjectSelect value={project} onChange={setProject} />
      </div>
      <ErrorLine error={deployments.error} />
      {deployments.isSuccess ? (
        <Table columns={columns} rows={deployments.data} rowKey={(d) => d.id} empty="No deploys yet. Merged work is released here." />
      ) : null}
      <Modal wide open={open !== null} title={open ? `Release ${shortSha(open.ref)} log` : ''} onClose={() => setOpen(null)}>
        <pre className="json">{open?.log}</pre>
      </Modal>
    </>
  );
}
