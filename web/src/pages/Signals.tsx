// The Signals page: production errors onett observed, and whether each one led to a task.
import { Link } from 'react-router-dom';
import { useSignals } from '../queries';
import { useParamState } from '../useParamState';
import { Button } from '../components/Button';
import { Empty } from '../components/Empty';
import { IdChip } from '../components/IdChip';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { FilterChips } from '../components/ops/FilterChips';
import { ListState } from '../components/ops/ListState';
import { Verdict } from '../components/ops/Verdict';
import { useChanged } from '../lib/useChanged';
import { cx, safeHref } from '../lib/format';

export function Signals() {
  const [project, setProject] = useParamState('project');
  const [task, setTask] = useParamState('task');
  const signals = useSignals(project);
  const marks = useChanged(
    signals.data,
    (s) => s.id,
    (s) => `${s.count}|${s.task_id ?? ''}`,
    project,
  );
  // Counted from the loaded rows, so the chips can show how many each choice would keep.
  const rows = signals.data ?? [];
  const withTask = rows.filter((s) => s.task_id).length;
  const without = rows.length - withTask;

  return (
    <>
      <PageHeader title="Signals" />
      <div className="ops-filters">
        <div className="filter-bar">
          <ProjectSelect value={project} onChange={setProject} />
        </div>
        {rows.length > 0 ? (
          <FilterChips
            label="Show"
            value={task}
            onChange={setTask}
            choices={[
              { value: '', label: 'All', count: rows.length },
              { value: 'none', label: 'No task', count: without },
              { value: 'has', label: 'Has a task', count: withTask },
            ]}
          />
        ) : null}
      </div>
      <ListState query={signals} what="signals" lead={1}>
        {(all) => {
          if (all.length === 0) {
            return project ? (
              <Empty>
                No production signals for this project. <Button onClick={() => setProject('')}>Show all projects</Button>
              </Empty>
            ) : (
              <Empty>
                No production signals. Observed errors appear here.
                <span> A project’s observers are set in <Link to="/config">Config</Link>.</span>
              </Empty>
            );
          }
          const shown = all.filter((s) => (task === 'none' ? !s.task_id : task === 'has' ? Boolean(s.task_id) : true));
          return (
            <>
              <Verdict
                tone="muted"
                main={`${all.length} ${all.length === 1 ? 'signal' : 'signals'} from production`}
                rest={`${withTask} with a task · ${without} with none${all.length === 200 ? ' · the newest 200' : ''}`}
              />
              {shown.length === 0 ? (
                <Empty>
                  {task === 'none' ? 'Every signal has a task.' : 'No signal has a task yet.'}{' '}
                  <Button onClick={() => setTask('')}>Show all signals</Button>
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="cell-wide">Title</th>
                        <th>Level</th>
                        <th className="ops-num">Events</th>
                        <th>First seen</th>
                        <th>Last seen</th>
                        <th>Project</th>
                        <th>What onett did</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((s) => {
                        const href = safeHref(s.url);
                        return (
                          <tr key={s.id} className={marks.entered.has(s.id) ? 'fx-enter' : undefined}>
                            <td className="cell-wide" data-label="Title">
                              {href ? (
                                <a href={href} target="_blank" rel="noopener noreferrer">
                                  {s.title}
                                </a>
                              ) : (
                                s.title
                              )}
                              {s.culprit ? <span className="ops-sub mono">{s.culprit}</span> : null}
                              {s.release ? <span className="ops-sub">release {s.release}</span> : null}
                            </td>
                            <td data-label="Level">
                              <span className={cx('tag', ['error', 'fatal'].includes(s.level.toLowerCase()) && 'tag-danger')}>{s.level}</span>
                            </td>
                            <td className="ops-num" data-label="Events">
                              {s.count.toLocaleString()}
                            </td>
                            <td data-label="First seen">
                              <RelTime value={s.first_seen} />
                            </td>
                            <td data-label="Last seen">
                              <RelTime value={s.last_seen} />
                            </td>
                            <td data-label="Project">
                              {s.project}
                              <span className="ops-sub">{s.source}</span>
                            </td>
                            <td data-label="What onett did">
                              {s.task_id ? (
                                <>
                                  Opened task <Link to={`/tasks/${s.task_id}`}><IdChip id={s.task_id} /></Link>
                                </>
                              ) : (
                                <span className="muted">No task opened</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </ListState>
    </>
  );
}
