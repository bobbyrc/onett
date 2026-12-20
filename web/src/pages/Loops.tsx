// The Loops page: one flat table of loops and projects, the ones that need a look first.
import './Loops.css';
import { Link } from 'react-router-dom';
import { useCan } from '../auth';
import { useControl, useLoops, usePausedProjects, useRunLoop } from '../queries';
import { Button } from '../components/Button';
import { Clamped } from '../components/BlockedReason';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { PageHeader } from '../components/PageHeader';
import { RelTime } from '../components/RelTime';
import { Cadence } from '../components/ops/Cadence';
import { FilterChips } from '../components/ops/FilterChips';
import { ListState } from '../components/ops/ListState';
import { StatePill } from '../components/ops/StatePill';
import { Verdict } from '../components/ops/Verdict';
import type { LoopView } from '../types';
import { GLOBAL_PROJECT } from '../lib/loopGrid';
import { loopLabel } from '../lib/loopLabel';
import { loopNext, loopState, loopVerdict, heldByPause, sortLoops, type LoopKind } from '../lib/loopState';
import { cx, formatGoDuration } from '../lib/format';
import { useChanged } from '../lib/useChanged';
import { useNow } from '../lib/clock';
import { parseTime } from '../lib/time';
import { useParamState } from '../useParamState';

/** The label for a project name. A global loop has no project, so it says so. */
const projectLabel = (project: string) => (project === GLOBAL_PROJECT ? 'all projects' : project);

export function Loops() {
  const loops = useLoops();
  const runLoop = useRunLoop();
  const canOperate = useCan('operate');
  const control = useControl();
  const pausedProjects = usePausedProjects();
  const [rawState, setState] = useParamState('state');
  // Only the three chips are filters; any other value in the URL shows every loop.
  const state = ['failed', 'late', 'off'].includes(rawState) ? rawState : '';
  const now = useNow();
  const rowKey = (l: LoopView) => JSON.stringify([l.name, l.project]);
  const marks = useChanged(loops.data, rowKey, (l) => `${l.last_run_at}|${l.last_error ?? ''}|${l.enabled}`);
  const linePaused = control.data?.paused === true;
  const stateOf = (l: LoopView) => loopState(l, now, heldByPause(l, linePaused, pausedProjects));

  // "Run" is an operator action: viewers see the loops without the button or its column.
  const runButton = (loop: LoopView) => {
    const pending = runLoop.isPending && runLoop.variables?.name === loop.name && runLoop.variables.project === loop.project;
    return (
      <Button
        variant="secondary"
        className="loop-run"
        disabled={pending}
        aria-busy={pending}
        aria-label={pending ? undefined : `Run ${loopLabel(loop.name)} for ${projectLabel(loop.project)}`}
        onClick={() => runLoop.mutate({ name: loop.name, project: loop.project })}
      >
        {pending ? 'Running…' : 'Run now'}
      </Button>
    );
  };

  return (
    <>
      <PageHeader title="Loops" />
      {runLoop.isSuccess && runLoop.variables ? (
        <p className="ops-said" role="status">
          Ran {loopLabel(runLoop.variables.name)} for {projectLabel(runLoop.variables.project)}.
        </p>
      ) : null}
      <ErrorLine error={runLoop.error} />
      <ListState query={loops} what="loops" rows={8} lead={2}>
        {(list) => {
          if (list.length === 0) {
            return (
              <Empty>
                No loops are configured. They are set in <Link to="/config?section=loops">Config, under Loops</Link>.
              </Empty>
            );
          }
          const kinds: LoopKind[] = list.map((l) => stateOf(l).kind);
          const count = (k: LoopKind) => kinds.filter((x) => x === k).length;
          const failed = count('failed');
          const late = count('late');
          const off = count('off');
          const verdict = loopVerdict(kinds, linePaused);
          const sorted = sortLoops(list, (l) => stateOf(l).kind);
          const shown = state === '' ? sorted : sorted.filter((l) => stateOf(l).kind === state);

          return (
            <>
              <Verdict tone={verdict.tone} main={verdict.main} rest={verdict.rest} />
              <div className="ops-filters">
                <FilterChips
                  label="Show"
                  value={state}
                  onChange={setState}
                  choices={[
                    { value: '', label: 'All', count: list.length },
                    { value: 'failed', label: 'Failing', count: failed },
                    { value: 'late', label: 'Late', count: late },
                    { value: 'off', label: 'Off', count: off },
                  ]}
                />
              </div>
              {canOperate ? null : <p className="callout callout-muted ops-why">Only an operator or an owner can run a loop by hand.</p>}
              {shown.length === 0 ? (
                <Empty>
                  {state === 'failed' ? 'No failing loops.' : state === 'late' ? 'No late loops.' : 'No loops are off.'}{' '}
                  <Button onClick={() => setState('')}>Show all loops</Button>
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Loop</th>
                        <th scope="col">Project</th>
                        <th scope="col">State</th>
                        <th scope="col" className="cell-wide">
                          Last run
                        </th>
                        <th scope="col">Next run</th>
                        {canOperate ? (
                          <th scope="col">
                            <span className="sr-only">Action</span>
                          </th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((loop) => {
                        const s = stateOf(loop);
                        const n = loopNext(loop, s, now);
                        return (
                          <tr key={rowKey(loop)}>
                            <td data-label="Loop">
                              <span className="ops-name">{loopLabel(loop.name)}</span>
                              <span className="loop-id mono">{loop.name}</span>
                            </td>
                            <td data-label="Project">{projectLabel(loop.project)}</td>
                            <td data-label="State">
                              <StatePill tone={s.tone} attention={marks.changed.has(rowKey(loop))}>
                                {s.word}
                              </StatePill>
                            </td>
                            <td data-label="Last run" className="cell-wide ops-cell-stack">
                              <div className="ops-stack">
                                {parseTime(loop.last_run_at) ? (
                                  <span>
                                    <RelTime value={loop.last_run_at} />
                                    {loop.item_count ? (
                                      <span className="muted">
                                        {' · '}
                                        {loop.item_count} {loop.item_count === 1 ? 'item' : 'items'}
                                      </span>
                                    ) : null}
                                  </span>
                                ) : (
                                  <span className="muted">never</span>
                                )}
                                {loop.last_error ? (
                                  <Clamped
                                    text={loop.last_error}
                                    className={cx('ops-long', s.kind === 'failed' && 'ops-long-bad')}
                                    more="Show full error"
                                    less="Hide error"
                                  />
                                ) : null}
                              </div>
                            </td>
                            <td data-label="Next run">
                              <span className={n.late ? 'loop-due-late' : undefined}>{n.text}</span>
                              {n.fill !== null ? <Cadence fill={n.fill} tone={n.late ? 'warn' : undefined} /> : null}
                              <span className="ops-sub">every {formatGoDuration(loop.every)}</span>
                            </td>
                            {canOperate ? <td className="loop-action">{runButton(loop)}</td> : null}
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
