import './Overview.css';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, getEventsHistory, listProblems } from '../api';
import { subscribe, useLiveStatus } from '../events';
import { keys } from '../keys';
import { useCan } from '../auth';
import { feedRows, shortTime } from '../lib/activity';
import { formatDateTime, parseTime } from '../lib/time';
import { axisMinutes } from '../lib/runbar';
import { useNow } from '../lib/clock';
import { buildNeeds } from '../lib/needs';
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
  const [recovery, setRecovery] = useState<'unreachable' | 'unavailable' | 'denied' | 'stale' | null>(null);
  const queryClient = useQueryClient();
  const projects = useProjects();
  const problems = useQuery({ queryKey: keys.problemsAll, queryFn: listProblems, refetchInterval: LIST_REFRESH_MS });
  const approvals = useApprovals('pending');
  const runs = useRuns({ status: 'starting,running', limit: 50 });
  const stats = useStats();
  const control = useControl();
  const liveStatus = useLiveStatus();
  const now = useNow();
  const needs = useMemo(() => buildNeeds(problems.data ?? [], approvals.data ?? []), [problems.data, approvals.data]);
  const longest = Math.max(0, ...(runs.data ?? []).map((r) => now - (parseTime(r.started_at)?.getTime() ?? now)));
  const count = projects.data?.length;
  // Nothing to show and onett is not answering: say so, and nothing else.
  const lists = [projects, problems, approvals];
  const denied = lists.some((q) => q.isError && q.error instanceof ApiError && q.error.status === 403);
  const missingFailed = lists.some((q) => q.isError && !q.data);
  const checking = lists.some((q) => q.isPending && !q.data);
  const stale = !denied && !missingFailed && lists.some((q) => q.isError && q.data && isUnreachable(q.error));
  const unavailable = !denied && !stale && lists.some((q) => q.isError);
  const unreachable = unavailable && lists.some((q) => q.isError && isUnreachable(q.error));
  // A stale board is dated by its oldest successful required read.
  const oldest = Math.min(...lists.filter((q) => q.data && q.dataUpdatedAt > 0).map((q) => q.dataUpdatedAt));
  const retry = async () => {
    setRecovery(denied ? 'denied' : stale ? 'stale' : unreachable ? 'unreachable' : 'unavailable');
    try {
      await Promise.all([keys.projectsAll, keys.problemsAll, keys.approvalList('pending')].map((queryKey) => queryClient.cancelQueries({ queryKey, exact: true })));
      await Promise.all([projects.refetch(), problems.refetch(), approvals.refetch()]);
    } finally {
      setRecovery(null);
    }
  };
  // Keep the last failure visible while TanStack Query clears its error for a refetch.
  const showDenied = denied || recovery === 'denied';
  const showStale = stale || recovery === 'stale';
  const showUnavailable = unavailable || recovery === 'unavailable' || recovery === 'unreachable';
  const showUnreachable = unreachable || recovery === 'unreachable';
  const verdict = verdictFor({
    // A cached empty list is not evidence of an empty daemon after a failed refresh.
    // A populated board cannot say nothing needs attention until its first approvals read settles.
    projects: count === 0 && projects.isError ? 1 : count === 0 ? (projects.isSuccess ? 0 : undefined) : count && (approvals.isPending || problems.isPending) ? undefined : count,
    owner,
    needs,
    activeRuns: stats.data?.active_runs ?? runs.data?.length ?? 0,
    paused: control.data?.paused ?? false,
    now,
    failed: (projects.isError && count === 0) || (problems.isError && !problems.data) || (approvals.isError && !approvals.data),
    unreachable: showUnreachable,
    checking,
    denied: showDenied,
    unavailable: showUnavailable,
    stale: showStale,
  });

  if (showUnreachable || showUnavailable || showDenied) {
    return (
      <div className="overview">
        <h1 className="sr-only">Overview</h1>
        <BoardVerdict verdict={verdict} />
        <p className="ov-refresh-note" role="status">
          {showUnreachable ? 'Check that onett is running and that this device can reach it.' : null}{showUnreachable ? ' ' : null}
          <button type="button" className="link-button" onClick={() => void retry()} disabled={recovery !== null}>
            {recovery !== null ? 'Trying again…' : 'Try again'}
          </button>
        </p>
        <Activity problems={[]} />
      </div>
    );
  }

  return (
    <div className="overview">
      <h1 className="sr-only">Overview</h1>
      <BoardVerdict verdict={verdict} actionsDisabled={showStale} />
      {showStale ? (
        <Callout tone="info">
          Last checked successfully at {shortTime(new Date(oldest), now)}. Showing the last available information.{' '}
          <button type="button" className="link-button" onClick={() => void retry()} disabled={recovery !== null}>
            {recovery !== null ? 'Trying again…' : 'Try again'}
          </button>
        </Callout>
      ) : (
        <>
          <ErrorLine error={problems.error ?? approvals.error ?? runs.error} />
          {!checking && !denied && !unavailable && !stale && liveStatus === 'reconnecting' ? <p className="ov-refresh-note" role="status">Live updates reconnecting.</p> : null}
        </>
      )}
      {count ? <OwnerUnreachableBanner /> : null}
      <HoldBanner />
      {showStale ? null : <SetupChecklist form="stations" dismissed={setupDismissed} onDismiss={() => setSetupDismissed(true)} />}
      <AndonBoard needs={needs} runs={runs.data ?? []} scale={axisMinutes(longest)} now={now} showProjectAction={setupDismissed || !owner} actionsDisabled={showStale} runsUnavailable={runs.isError} needsChecking={checking} />
      {showStale ? null : <SetupChecklist form="strip" dismissed={setupDismissed} onDismiss={() => setSetupDismissed(true)} />}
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
      <ErrorLine error={history.error} unreachable="Activity could not load." />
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
