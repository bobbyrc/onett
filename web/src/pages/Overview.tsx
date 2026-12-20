import './Overview.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getEventsHistory, listProblems } from '../api';
import { subscribe, useLiveStatus } from '../events';
import { keys } from '../keys';
import { useCan } from '../auth';
import { feedRows, shortTime } from '../lib/activity';
import { cx } from '../lib/format';
import { headlineFor } from '../lib/headline';
import { doneToday, placeTasks, shippedToday } from '../lib/line';
import { useNow } from '../lib/clock';
import { buildNeeds } from '../lib/needs';
import { usePageTitle } from '../lib/pageTitle';
import type { Tone } from '../lib/status';
import { formatDateTime, formatDuration, parseTime } from '../lib/time';
import { useFlip } from '../lib/useFlip';
import { isUnreachable } from '../lib/verdict';
import { useParamState } from '../useParamState';
import { Callout } from '../components/Callout';
import { DecisionPane } from '../components/DecisionPane';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { HeartbeatCard } from '../components/HeartbeatCard';
import { HoldBanner } from '../components/HoldBanner';
import { InboxHero } from '../components/InboxHero';
import { LineStrip } from '../components/LineStrip';
import { MovingList } from '../components/MovingList';
import { NeedRow } from '../components/NeedRow';
import { NewWork } from '../components/NewWork';
import { OwnerUnreachableBanner } from '../components/OwnerUnreachableBanner';
import { setupChecklistWasDismissed, SetupChecklist } from '../components/SetupChecklist';
import { Shape } from '../components/Shape';
import { LIST_REFRESH_MS, useApprovals, useControl, useDeployments, useProjects, useRuns, useStats, useTasks } from '../queries';
import type { OnettEvent, Problem } from '../types';
import type { Need } from '../lib/needs';

export { RunItem } from '../components/RunItem';

const ACTIVITY_LIMIT = 100;
/** Rows shown before "Show all": enough to see what just happened without burying the page. */
const ACTIVITY_SHOWN = 10;
const ACTIVE = 'queued,running,review,awaiting_approval,merged,deploying,blocked';
const DONE_LIMIT = 100;
/** How long the stamp ("Approved") covers a decided card before the next decision opens. */
const STAMP_MS = 700;
/** The live stream has to be down this long before the page says the connection is lost. */
const LOST_MS = 5000;
/** How long "Back online" stays. */
const SAY_MS = 2400;

type Decided = { need: Need; index: number; word: string; tone: Tone };

/**
 * Whether the live stream is lost (down for more than LOST_MS, counted from mount when it never
 * connected) or came back just now. The state is only set from timer callbacks, never in the effect body.
 */
function useConnection(live: boolean) {
  const [s, setS] = useState({ lost: false, back: false });
  useEffect(() => {
    if (live) {
      const settle = setTimeout(() => setS((p) => (p.lost ? { lost: false, back: true } : p)), 0);
      const quiet = setTimeout(() => setS((p) => (p.back ? { ...p, back: false } : p)), SAY_MS);
      return () => {
        clearTimeout(settle);
        clearTimeout(quiet);
      };
    }
    const down = setTimeout(() => setS((p) => ({ ...p, lost: true, back: false })), LOST_MS);
    return () => clearTimeout(down);
  }, [live]);
  return s;
}

/** The note while the live stream is down: how old what is on screen is, counting up. */
function LostNote({ since }: { since: number }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <Callout tone="info">
      {Number.isFinite(since)
        ? `Connection lost. This is what onett knew ${formatDuration(tick - since)} ago. Reconnecting…`
        : 'Connection lost. Reconnecting…'}
    </Callout>
  );
}

export function Overview() {
  const owner = useCan('administer');
  const [setupDismissed, setSetupDismissed] = useState(setupChecklistWasDismissed);
  const projects = useProjects();
  const problems = useQuery({ queryKey: keys.problemsAll, queryFn: listProblems, refetchInterval: LIST_REFRESH_MS });
  const approvals = useApprovals('pending');
  const runs = useRuns({ status: 'starting,running', limit: 50 });
  const active = useTasks({ status: ACTIVE, limit: 500 });
  const done = useTasks({ status: 'done', limit: DONE_LIMIT });
  const deployments = useDeployments('');
  const stats = useStats();
  const control = useControl();
  const now = useNow();
  const live = useLiveStatus() === 'live';
  const connection = useConnection(live);
  const lost = connection.lost && !live;
  usePageTitle('Inbox');

  const [needParam, setNeed] = useParamState('need');
  const [stage, setStage] = useParamState('stage');
  const [track, setTrack] = useParamState('track');
  const [params] = useSearchParams();
  const { hash } = useLocation();

  const needs = useMemo(() => buildNeeds(problems.data ?? [], approvals.data ?? []), [problems.data, approvals.data]);
  const tokens = useMemo(() => {
    const today = doneToday(done.data ?? [], now);
    return placeTasks([...(active.data ?? []), ...today], deployments.data ?? []);
  }, [active.data, done.data, deployments.data, now]);
  const shipped = done.data ? shippedToday(done.data, now, DONE_LIMIT) : undefined;
  const taskById = useMemo(() => new Map((active.data ?? []).map((t) => [t.id, t])), [active.data]);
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
  const listsLoaded = problems.data !== undefined && approvals.data !== undefined;
  const headline = headlineFor({
    // A cached empty list is not evidence of an empty daemon after a failed refresh.
    // A populated board cannot say nothing needs attention until its first approvals read settles.
    projects: count === 0 && projects.isError ? 1 : count === 0 ? (projects.isSuccess ? 0 : undefined) : count && (approvals.isPending || problems.isPending) ? undefined : count,
    owner,
    needs,
    moving: tokens.filter((t) => t.state === 'moving').length,
    queued: tokens.filter((t) => t.state === 'queued').length,
    shipped,
    costToday: stats.data?.cost_today_usd,
    budget: stats.data?.daily_budget_usd,
    paused: control.data?.paused,
    live: !(lost || stale),
    failed: (projects.isError && count === 0) || (problems.isError && !problems.data) || (approvals.isError && !approvals.data),
    unreachable,
  });

  // The decision just made keeps its row and its card for the length of the stamp.
  const [decided, setDecided] = useState<Decided | null>(null);
  const stampTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(stampTimer.current), []);
  const shown = useMemo(() => {
    if (!decided || needs.some((n) => n.key === decided.need.key)) return needs;
    const copy = [...needs];
    copy.splice(Math.min(decided.index, copy.length), 0, decided.need);
    return copy;
  }, [needs, decided]);
  const selected = decided?.need ?? shown.find((n) => n.key === needParam) ?? shown[0];
  const detail = needParam !== '' && shown.some((n) => n.key === needParam);
  const selectedIndex = selected ? shown.findIndex((n) => n.key === selected.key) : -1;

  const onDecided = (word: string, tone: Tone) => {
    if (decided || !selected) return;
    const index = needs.findIndex((n) => n.key === selected.key);
    const next = needs[index + 1]?.key ?? (index > 0 ? needs[index - 1].key : '');
    setDecided({ need: selected, index: Math.max(index, 0), word, tone });
    stampTimer.current = setTimeout(() => {
      setDecided(null);
      setNeed(next);
    }, STAMP_MS);
  };

  // Rows that arrive after the first load fade in. Kept as state derived while rendering (the
  // documented way to react to a change in what was rendered before), not as a ref read in render.
  const signature = needs.map((n) => n.key).join('|');
  const [seen, setSeen] = useState({ signature: '', keys: new Set<string>(), fresh: new Set<string>(), loaded: false });
  if (listsLoaded && (!seen.loaded || seen.signature !== signature)) {
    setSeen({
      signature,
      keys: new Set(needs.map((n) => n.key)),
      fresh: seen.loaded ? new Set(needs.filter((n) => !seen.keys.has(n.key)).map((n) => n.key)) : new Set<string>(),
      loaded: true,
    });
  }

  // An old link, /#need-<key>, opens that decision once.
  const hashHandled = useRef(false);
  useEffect(() => {
    if (hashHandled.current) return;
    hashHandled.current = true;
    if (needParam || !hash.startsWith('#need-')) return;
    try {
      setNeed(decodeURIComponent(hash.slice('#need-'.length)));
    } catch {
      // A malformed link opens nothing.
    }
  }, [hash, needParam, setNeed]);

  // The keys read what the page shows now through a ref, so the listener is added only once.
  const latest = useRef({ needs, selected, setNeed, stamped: false });
  useEffect(() => {
    latest.current = { needs, selected, setNeed, stamped: decided !== null };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('.modal-backdrop')) return;
      const key = event.key.toLowerCase();
      const { needs: list, selected: current, setNeed: select, stamped } = latest.current;
      // The stamped card still shows live buttons for a moment: no key makes a second decision.
      if (stamped) return;
      if (key === 'j' || key === 'k') {
        if (list.length === 0) return;
        const at = current ? list.findIndex((n) => n.key === current.key) : -1;
        const step = key === 'j' ? 1 : -1;
        select(list[(Math.max(at, 0) + step + list.length) % list.length].key);
      } else if (key === 'n') {
        const input = document.getElementById('new-work-input');
        if (!input) return;
        event.preventDefault();
        input.scrollIntoView({ block: 'center' });
        input.focus();
      } else if (key === 'a' || key === 'x' || key === 'r' || key === 'o') {
        document.querySelector<HTMLElement>(`[data-pane] [data-key="${key}"]`)?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const flipRef = useFlip<HTMLUListElement>([shown.map((n) => n.key).join('|')]);
  const rowTo = (key: string) => {
    const next = new URLSearchParams(params);
    next.set('need', key);
    return `?${next.toString()}`;
  };
  const backParams = new URLSearchParams(params);
  backParams.delete('need');
  const backTo = `?${backParams.toString()}`;
  // After a row is chosen the card's title takes focus; on a phone the card replaces the queue.
  const focusCard = useRef(false);
  const onOpen = () => {
    focusCard.current = true;
    if (window.matchMedia('(max-width: 759px)').matches) window.scrollTo(0, 0);
  };

  // The card is keyed by need, so it has mounted by the time this runs after the choice.
  const selectedKey = selected?.key;
  useEffect(() => {
    if (!focusCard.current) return;
    focusCard.current = false;
    document.querySelector<HTMLElement>('[data-pane] .dec-title')?.focus({ preventScroll: true });
  }, [selectedKey]);

  if (unreachable) {
    return (
      <div className="inbox">
        <InboxHero headline={headline} />
      </div>
    );
  }

  const first =
    count === 0 ? (
      owner && !setupDismissed ? (
        <SetupChecklist form="stations" dismissed={setupDismissed} onDismiss={() => setSetupDismissed(true)} />
      ) : (
        <Empty>No project yet. {owner ? 'Add one under Moving by itself.' : 'Ask an owner to add one.'}</Empty>
      )
    ) : null;

  return (
    <div className={cx('inbox', needs.length > 0 && 'has-needs', detail && 'is-detail', (stale || lost) && 'is-stale')}>
      <div className="inbox-status">
        <InboxHero headline={headline} />
        <NewWork projects={projects.data} />
      </div>
      <div className="inbox-notices">
        {stale ? (
          <Callout tone="info">
            Not updated since {shortTime(new Date(oldest), now)}. onett is not answering; this is what it last said.
          </Callout>
        ) : lost ? (
          <LostNote since={oldest} />
        ) : connection.back ? (
          <Callout tone="muted">Back online. Catching up.</Callout>
        ) : null}
        {stale ? null : <ErrorLine error={projects.error ?? problems.error ?? approvals.error ?? runs.error ?? active.error} />}
        {count ? <OwnerUnreachableBanner /> : null}
        <HoldBanner />
      </div>
      <LineStrip
        tokens={tokens}
        shipped={shipped}
        stage={stage}
        onStage={setStage}
        open={track === '1'}
        onOpen={(open) => setTrack(open ? '1' : '')}
        teaching={count === 0}
        paused={control.data?.paused ?? false}
        stale={stale || lost}
        ready={active.data !== undefined && deployments.data !== undefined}
      />
      <div className="inbox-split">
        <div className="inbox-queue">
          <section className="q" aria-labelledby="needs-h">
            <h2 id="needs-h">
              Needs you <span className="count">{needs.length}</span>
            </h2>
            <ul className="q-list" ref={flipRef}>
              {shown.map((need) => {
                const taskId = need.kind === 'approval' ? need.approval.task_id : need.problem.tasks?.[0]?.id;
                return (
                  <NeedRow
                    key={need.key}
                    need={need}
                    task={taskId ? taskById.get(taskId) : undefined}
                    now={now}
                    selected={selected?.key === need.key}
                    leaving={decided?.need.key === need.key}
                    entering={seen.fresh.has(need.key)}
                    to={rowTo(need.key)}
                    onOpen={onOpen}
                  />
                );
              })}
            </ul>
            {listsLoaded && shown.length === 0 ? <p className="q-none">Nothing right now.</p> : null}
            {shown.length > 0 ? (
              <p className="q-keys" aria-hidden="true">
                <kbd>J</kbd>
                <kbd>K</kbd> next and previous · <kbd>N</kbd> new work
              </p>
            ) : null}
          </section>
          <MovingList projects={count === 0 && projects.isError ? undefined : projects.data} tokens={tokens} runs={runs.data ?? []} now={now} showProjectAction={setupDismissed || !owner} />
        </div>
        <DecisionPane
          need={selected}
          position={selected && selectedIndex >= 0 ? { index: selectedIndex, total: shown.length } : null}
          decided={decided ? { word: decided.word, tone: decided.tone } : null}
          onDecided={onDecided}
          now={now}
          loading={!listsLoaded}
          first={first}
          backTo={backTo}
        />
      </div>
      <SetupChecklist form="strip" dismissed={setupDismissed} onDismiss={() => setSetupDismissed(true)} />
      <div className="inbox-foot">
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
              {row.lamp ? <Shape tone={row.lamp === 'stop' ? 'danger' : 'accent'} /> : null}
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
