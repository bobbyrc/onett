// The Friction page: what agents report slowing them down, and whether each report became an issue.
import { Link } from 'react-router-dom';
import type { Friction } from '../types';
import { useFriction } from '../queries';
import { useParamState } from '../useParamState';
import { Button } from '../components/Button';
import { ClampedMarkdown } from '../components/ClampedMarkdown';
import { Empty } from '../components/Empty';
import { IdChip } from '../components/IdChip';
import { PageHeader } from '../components/PageHeader';
import { ProjectSelect } from '../components/ProjectSelect';
import { RelTime } from '../components/RelTime';
import { FilterChips } from '../components/ops/FilterChips';
import { ListState } from '../components/ops/ListState';
import { StatePill } from '../components/ops/StatePill';
import { Verdict } from '../components/ops/Verdict';
import { useChanged } from '../lib/useChanged';
import { safeHref } from '../lib/format';

/** Open is the default: a report with no known issue state counts as open. */
const ISSUE_FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'all', label: 'All' },
  { value: 'closed', label: 'Closed' },
] as const;

function matchesIssueFilter(f: Friction, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'closed') return f.issue_state === 'closed';
  return f.issue_state !== 'closed';
}

export function Friction() {
  const [project, setProject] = useParamState('project');
  const [issue, setIssue] = useParamState('issue');
  const issueFilter = issue || 'open';
  const friction = useFriction(project);
  const marks = useChanged(
    friction.data,
    (f) => f.id,
    (f) => `${f.count}|${f.issue_state ?? ''}|${f.issue_url ?? ''}`,
    project,
  );
  // Counted from the loaded rows, so the chips can show how many each choice would keep.
  const rows = friction.data ?? [];
  const closedCount = rows.filter((f) => f.issue_state === 'closed').length;
  const openCount = rows.length - closedCount;
  const notFiled = rows.filter((f) => !safeHref(f.issue_url)).length;
  const counts = { open: openCount, all: rows.length, closed: closedCount };

  return (
    <>
      <PageHeader title="Friction" />
      <div className="ops-filters">
        <div className="filter-bar">
          <ProjectSelect value={project} onChange={setProject} />
        </div>
        {rows.length > 0 ? (
          <FilterChips
            segmented
            label="Issue"
            value={issueFilter}
            onChange={setIssue}
            choices={ISSUE_FILTERS.map((o) => ({ value: o.value, label: o.label, count: counts[o.value] }))}
          />
        ) : null}
      </div>
      <ListState query={friction} what="friction reports" lead={1}>
        {(all) => {
          if (all.length === 0) {
            return project ? (
              <Empty>
                No friction reported for this project. <Button onClick={() => setProject('')}>Show all projects</Button>
              </Empty>
            ) : (
              <Empty>No friction reported. Agents report what slows them down here.</Empty>
            );
          }
          const shown = all.filter((f) => matchesIssueFilter(f, issueFilter));
          return (
            <>
              <Verdict
                tone="muted"
                main={`${openCount} open friction ${openCount === 1 ? 'report' : 'reports'}`}
                rest={`${notFiled} not filed as an issue · ${closedCount} closed${all.length === 200 ? ' · the newest 200' : ''}`}
              />
              {shown.length === 0 ? (
                <Empty>
                  {issueFilter === 'closed' ? 'No closed friction reports.' : 'No open friction reports.'}{' '}
                  <Button onClick={() => setIssue('all')}>Show all reports</Button>
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="cell-wide">Report</th>
                        <th>Project</th>
                        <th className="ops-num">Times reported</th>
                        <th>Where it went</th>
                        <th>From run</th>
                        <th>First reported</th>
                        <th>Last reported</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((f) => {
                        const href = safeHref(f.issue_url);
                        return (
                          <tr key={f.id} className={marks.entered.has(f.id) ? 'fx-enter' : undefined}>
                            <td className="cell-wide" data-label="Report">
                              <span className="ops-name">{f.title}</span>
                              {f.body ? (
                                <div className="ops-sub">
                                  <ClampedMarkdown text={f.body} lines={2} />
                                </div>
                              ) : null}
                            </td>
                            <td data-label="Project">{f.project}</td>
                            <td className="ops-num" data-label="Times reported">
                              {f.count.toLocaleString()}
                            </td>
                            <td data-label="Where it went">
                              {href ? (
                                <>
                                  <a href={href} target="_blank" rel="noopener noreferrer">
                                    {f.issue ? `Issue #${f.issue}` : 'Issue'}
                                  </a>{' '}
                                  <StatePill tone={f.issue_state === 'closed' ? 'ok' : 'muted'}>
                                    {f.issue_state === 'closed' ? 'closed' : 'open'}
                                  </StatePill>
                                </>
                              ) : (
                                <span className="muted">Not filed</span>
                              )}
                            </td>
                            <td data-label="From run">
                              {f.run_id ? <Link to={`/runs/${f.run_id}`}><IdChip id={f.run_id} /></Link> : '—'}
                            </td>
                            <td data-label="First reported">
                              <RelTime value={f.created_at} />
                            </td>
                            <td data-label="Last reported">
                              <RelTime value={f.updated_at} />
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
