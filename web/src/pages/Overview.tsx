import './Overview.css';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, getEventsHistory, listProblems } from '../api';
import { subscribe } from '../events';
import { keys } from '../keys';
import { useCan } from '../auth';
import { feedRows, shortTime } from '../lib/activity';
import { formatDateTime, parseTime } from '../lib/time';
import { axisMinutes } from '../lib/runbar';
import { useNow } from '../lib/clock';
import { buildNeeds } from '../lib/needs';
import { boardLanes } from '../lib/lanes';
import { isUnreachable, verdictFor } from '../lib/verdict';
import { Callout } from '../components/Callout';
import { AndonBoard } from '../components/AndonBoard';
import { BoardVerdict } from '../components/BoardVerdict';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { HeartbeatCard } from '../components/HeartbeatCard';
import { HoldBanner } from '../components/HoldBanner';
import { OwnerUnreachableBanner } from '../components/OwnerUnreachableBanner';
import { setupChecklistWasDismissed, SetupChecklist } from '../components/SetupChecklist';
import { LIST_REFRESH_MS, useApprovals, useControl, useProjects, useRuns, useStats } from '../queries';
import type { OnettEvent, Problem } from '../types';

export { RunItem } from '../components/RunItem';

const ACTIVITY_LIMIT = 100;
/** Rows shown before "Show all": enough to see what just happened without burying the page. */
const ACTIVITY_SHOWN = 10;

export function Overview() {
  const owner = useCan('administer');
  const [setupDismissed, setSetupDismissed] = useState(setupChecklistWasDismissed);
  const projects = useProjects();
  const problems = useQuery({ queryKey: keys.problemsAll, queryFn: listProblems, refetchInterval: LIST_REFRESH_MS });
  const approvals = useApprovals('pending');
  const runs = useRuns({ status: 'starting,running', limit: 50 });
  const stats = useStats();
  const control = useControl();
  const now = useNow();
  const needs = useMemo(
    () => buildNeeds(
      problems.error instanceof ApiError && problems.error.status === 403 ? [] : problems.data ?? [],
      approvals.error instanceof ApiError && approvals.error.status === 403 ? [] : approvals.data ?? [],
    ),
    [problems.data, problems.error, approvals.data, approvals.error],
  );
  const orderedNeeds = useMemo(() => {
    const board = boardLanes(projects.data ?? [], needs, runs.data ?? []);
    const inBoardOrder = board.lanes.flatMap((lane) => lane.needs);
    return needs.length === 0 ? [] : [needs[0], ...inBoardOrder.filter((need) => need.key !== needs[0].key)];
  }, [projects.data, needs, runs.data]);
  const availableNeedKeys = useMemo(
    () => projects.data && !projects.error
      ? new Set(needs.filter((need) => projects.data?.some((project) => project.name === need.project)).map((need) => need.key))
      : new Set<string>(),
    [projects.data, projects.error, needs],
  );
  const longest = Math.max(0, ...(runs.data ?? []).map((r) => now - (parseTime(r.started_at)?.getTime() ?? now)));
  const count = projects.data?.length;
  // Nothing to show and onett is not answering: say so, and nothing else.
  const unreachable =
    (projects.isError && !projects.data) ||
    (count === 0 && projects.isError && isUnreachable(projects.error)) ||
    (problems.isError && !problems.data && isUnreachable(problems.error)) ||
    (approvals.isError && !approvals.data && isUnreachable(approvals.error));
  // Data is on screen but the latest refetch failed: say how old it is.
  const lists = [projects, problems, approvals];
  const stale = !unreachable && lists.some((q) => q.isError && q.data && isUnreachable(q.error));
  const oldest = Math.min(...lists.filter((q) => q.data && q.dataUpdatedAt > 0).map((q) => q.dataUpdatedAt));
  const verdict = verdictFor({
    // A cached empty list is not evidence of an empty daemon after a failed refresh.
    // A populated board cannot say nothing needs attention until its first approvals read settles.
    projects: count === 0 && projects.isError ? 1 : count === 0 ? (projects.isSuccess ? 0 : undefined) : count && (approvals.isPending || problems.isPending) ? undefined : count,
    owner,
    needs,
    followOnNeeds: orderedNeeds.slice(1),
    activeRuns: stats.data?.active_runs ?? runs.data?.length ?? 0,
    paused: control.data?.paused ?? false,
    now,
    failed: (projects.isError && count === 0) || (problems.isError && !problems.data) || (approvals.isError && !approvals.data),
    unreachable,
  });

  if (unreachable) {
    return (
      <div className="overview">
        <h1 className="sr-only">Overview</h1>
        <BoardVerdict verdict={verdict} availableNeedKeys={availableNeedKeys} />
      </div>
    );
  }

  return (
    <div className="overview">
      <h1 className="sr-only">Overview</h1>
      <BoardVerdict verdict={verdict} availableNeedKeys={availableNeedKeys} />
      {stale ? (
        <Callout tone="info">
          Not updated since {shortTime(new Date(oldest), now)}. onett is not answering; this is what it last said.
        </Callout>
      ) : (
        <ErrorLine error={problems.error ?? approvals.error ?? runs.error} />
      )}
      {count ? <OwnerUnreachableBanner /> : null}
      <HoldBanner />
      <SetupChecklist form="stations" dismissed={setupDismissed} onDismiss={() => setSetupDismissed(true)} />
      <AndonBoard needs={needs} runs={runs.data ?? []} scale={axisMinutes(longest)} now={now} showProjectAction={setupDismissed || !owner} />
      <SetupChecklist form="strip" dismissed={setupDismissed} onDismiss={() => setSetupDismissed(true)} />
      <div className="ov-foot">
        <HeartbeatCard />
        <Activity problems={problems.data ?? []} />
      </div>
    </div>
  );
}

export function Activity({ problems }: { problems: Problem[] }) {
  const history = useQuery({
    queryKey: keys.eventsHistory,
    queryFn: () => getEventsHistory({ limit: ACTIVITY_LIMIT }),
    refetchInterval: 30_000,
  });
  const [live, setLive] = useState<OnettEvent[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(
    () =>
      subscribe((ev) => {
        // Output and chat deltas are not activity; they would flood the feed.
        if (ev.type === 'run.log' || ev.type === 'chat.delta') return;
        setLive((prev) => [ev, ...prev].slice(0, ACTIVITY_LIMIT));
      }),
    [],
  );

  const events = useMemo(() => {
    const seen = new Set<string>();
    const merged: OnettEvent[] = [];
    for (const ev of [...live, ...(history.data ?? [])]) {
      const key = ev.id > 0 ? `id:${ev.id}` : `${ev.type}:${ev.time}:${ev.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(ev);
    }
    return merged
      .sort((a, b) => (parseTime(b.time)?.getTime() ?? 0) - (parseTime(a.time)?.getTime() ?? 0))
      .slice(0, ACTIVITY_LIMIT);
  }, [live, history.data]);
  const now = useNow();
  // Whole minutes: the rows only change their words when the minute does.
  const minute = Math.floor(now / 60_000) * 60_000;
  const rows = useMemo(() => feedRows(events, problems, minute), [events, problems, minute]);

  return (
    <section className="section" aria-labelledby="activity">
      <h2 id="activity">
        Activity <span className="section-note">newest first</span>
      </h2>
      <ErrorLine error={history.error} />
      {history.isSuccess && rows.length === 0 ? <Empty>No activity yet. Events appear here as work moves.</Empty> : null}
      <ol className="feed ov-feed">
        {(showAll ? rows : rows.slice(0, ACTIVITY_SHOWN)).map((row) => (
          <li key={row.key} className="feed-row">
            <time className="feed-time" dateTime={row.time?.toISOString()} title={row.time ? formatDateTime(row.time) : undefined}>
              {row.time ? shortTime(row.time, minute) : '—'}
            </time>
            <span className="feed-message">
              {row.lamp ? <span className={`lamp lamp-${row.lamp}`} aria-hidden="true" /> : null}
              {row.parts.map((part, i) =>
                part.to ? (
                  <Link key={i} to={part.to}>
                    {part.text}
                  </Link>
                ) : (
                  <span key={i}>{part.text}</span>
                ),
              )}
              {row.note ? <span className="ov-feed-note"> · {row.note}</span> : null}
            </span>
            {row.project ? <span className="ov-feed-where">{row.project}</span> : null}
          </li>
        ))}
      </ol>
      {rows.length > ACTIVITY_SHOWN ? (
        <button type="button" className="link-button small feed-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      ) : null}
    </section>
  );
}
