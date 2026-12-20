// "Moving by itself" on the Inbox: one compact row per task that needs nobody, grouped by project,
// and one per chat turn. Cancelling a run and its details are on the task's page.
import { Link } from 'react-router-dom';
import { useCan } from '../auth';
import { agentLabel } from '../lib/agentLabel';
import { chatRunHref } from '../lib/chatRunLink';
import { cx } from '../lib/format';
import { movingGroups } from '../lib/lanes';
import type { LineToken } from '../lib/line';
import type { ProjectView, Run } from '../types';
import { Shape } from './Shape';
import './MovingList.css';

interface Props { projects: ProjectView[] | undefined; tokens: LineToken[]; runs: Run[]; showProjectAction: boolean }

function ChatRow({ run }: { run: Run }) {
  return (
    <Link className="mv-row tone-info" to={chatRunHref(run)}>
      <Shape tone="info" spin />
      <span className="t">Chat with {agentLabel(run.role)}</span>
      <span className="s">Answering</span>
    </Link>
  );
}

export function MovingList({ projects, tokens, runs, showProjectAction }: Props) {
  const owner = useCan('administer');
  const m = movingGroups(projects ?? [], tokens, runs);

  return (
    <section className="mv" aria-labelledby="moving-h">
      <h2 id="moving-h" className="sub-h">Moving by itself <span className="count">{m.count}</span></h2>
      {projects === undefined ? null : projects.length === 0 ? (
        <div className="empty mv-empty">
          <p>{owner ? 'Project activity appears here after you add a project.' : 'Project activity appears here after an owner adds a project.'}</p>
          {owner && showProjectAction ? <Link className="btn btn-primary" to="/projects?add=1">Add a project</Link> : null}
        </div>
      ) : (
        <div className="mv-list">
          {m.groups.map((g) => (
            <div key={g.name} className="mv-group">
              <h3>
                <Link to={`/tasks?project=${encodeURIComponent(g.name)}`}>{g.name}</Link> · {g.tasks.length + g.chats.length}
              </h3>
              {g.tasks.map((t) => (
                <Link key={t.id} className={cx('mv-row', `tone-${t.tone}`)} to={`/tasks/${t.id}`}>
                  <Shape tone={t.tone} spin={t.state === 'moving' && (t.stage === 'run' || t.stage === 'ci')} />
                  <span className="t">{t.title}</span>
                  <span className="s">{t.words}</span>
                </Link>
              ))}
              {g.chats.map((run) => <ChatRow key={run.id} run={run} />)}
            </div>
          ))}
          {m.loose.length ? (
            <div className="mv-group">
              <h3>No project · {m.loose.length}</h3>
              {m.loose.map((run) => <ChatRow key={run.id} run={run} />)}
            </div>
          ) : null}
          {m.count === 0 ? <p className="mv-idle">Nothing is running or queued.</p> : null}
        </div>
      )}
    </section>
  );
}
