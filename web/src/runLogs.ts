import { useEffect, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { getRunLogs } from './api';
import { eventStream, subscribe, useLiveConnectionGeneration, useLiveStatus, watch } from './events';
import { keys } from './keys';
import { createFrameBatcher, type FrameBatcher } from './lib/frameBatch';
import { maxSeq, mergeLogLines } from './lib/logs';
import type { LogLine } from './types';

const PAGE = 1_000;
const POLL_MS = 3_000;

/** Reads every page of a run's log. */
export async function fetchAllLogs(runId: string): Promise<LogLine[]> {
  return (await fetchLogsAfter(runId, 0)) ?? [];
}

async function fetchLogsAfter(runId: string, after: number, isCurrent: () => boolean = () => true): Promise<LogLine[] | null> {
  const out: LogLine[] = [];
  for (;;) {
    if (!isCurrent()) return null;
    const page = await getRunLogs(runId, { after, limit: PAGE });
    if (!isCurrent()) return null;
    out.push(...page);
    if (page.length < PAGE) return out;
    after = maxSeq(page);
  }
}

interface CatchUpOwner {
  runId: string;
  mode: 'live' | 'finished';
  epoch: number;
  connectionGeneration: number;
  mounted: boolean;
  retired: boolean;
  inFlight: Promise<void> | null;
  queuedAfterSubscription: boolean;
  retryTimer: number | null;
}

/**
 * A run's output: the stored log first, then live run.log events for this run. Duplicates are
 * dropped by seq. When the run is active but the stream is down, the log is polled every 3s.
 */
export function useRunLogLines(runId: string | undefined, active: boolean): { lines: LogLine[]; loading: boolean; error?: Error } {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  // The run id the server has confirmed a watch for. Holding the id, not a flag, means a value left
  // over from the previous run never matches the new one.
  const [subscribedRunId, setSubscribedRunId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const live = useLiveStatus() === 'live';
  const connectionGeneration = useLiveConnectionGeneration();
  const logMode = active ? 'live' : 'finished';
  const linesRef = useRef<LogLine[]>([]);
  // Live events can be ahead of the durable log while the server is installing a watch. Keep the
  // catch-up cursor tied to the last stored response, not the largest line currently displayed.
  const storedSeqRef = useRef(0);
  const currentRunIdRef = useRef(runId);
  const liveRef = useRef(live);
  const logModeRef = useRef(logMode);
  const connectionGenerationRef = useRef(connectionGeneration);
  const requestEpochRef = useRef(0);
  const initialRequestIdRef = useRef(0);
  const initialRunIdRef = useRef<string | undefined>(undefined);
  const catchUpOwnerRef = useRef<CatchUpOwner | null>(null);
  // Update during render so a response arriving between render and effect cleanup is already stale.
  currentRunIdRef.current = runId;
  logModeRef.current = logMode;
  connectionGenerationRef.current = connectionGeneration;
  if (liveRef.current !== live) {
    liveRef.current = live;
    requestEpochRef.current += 1;
  }
  const ownerKey = runId ? `${runId}:${logMode}:${requestEpochRef.current}:${connectionGeneration}` : '';
  let owner = catchUpOwnerRef.current;
  if (!owner || `${owner.runId}:${owner.mode}:${owner.epoch}:${owner.connectionGeneration}` !== ownerKey) {
    if (owner) {
      owner.retired = true;
      if (owner.retryTimer !== null) window.clearTimeout(owner.retryTimer);
      owner.retryTimer = null;
    }
    owner = runId ? {
      runId, mode: logMode, epoch: requestEpochRef.current, connectionGeneration, retired: false,
      mounted: false, inFlight: null, queuedAfterSubscription: false, retryTimer: null,
    } : null;
    catchUpOwnerRef.current = owner;
  }
  const isOwnerCurrent = (candidate: CatchUpOwner) => catchUpOwnerRef.current === candidate
    && candidate.mounted && !candidate.retired && currentRunIdRef.current === candidate.runId
    && logModeRef.current === candidate.mode && requestEpochRef.current === candidate.epoch
    && connectionGenerationRef.current === candidate.connectionGeneration;
  useEffect(() => {
    if (owner) owner.mounted = true;
    return () => {
      if (!owner) return;
      owner.mounted = false;
      // React StrictMode replays effect cleanup and setup on mount. Defer retirement until the
      // next microtask so that replay can reattach this owner without losing its retry timer.
      queueMicrotask(() => {
        if (owner.mounted) return;
        owner.retired = true;
        if (owner.retryTimer !== null) window.clearTimeout(owner.retryTimer);
        owner.retryTimer = null;
        if (catchUpOwnerRef.current === owner) catchUpOwnerRef.current = null;
      });
    };
  }, [owner]);
  const batcherRef = useRef<FrameBatcher<LogLine> | null>(null);

  // Reconnect readiness follows the log mode the committed view currently renders, even when
  // its next read is waiting for a WebSocket acknowledgement or the run becomes terminal.
  useEffect(() => {
    eventStream.runLogViewChanged(runId, logMode);
  }, [runId, logMode]);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  // Initial load for this run.
  useEffect(() => {
    let cancelled = false;
    const requestId = ++initialRequestIdRef.current;
    const isCurrent = () => !cancelled && currentRunIdRef.current === runId
      && initialRequestIdRef.current === requestId;
    if (initialRunIdRef.current !== runId) {
      initialRunIdRef.current = runId;
      setLines([]);
      storedSeqRef.current = 0;
    }
    setLoaded(false);
    setError(null);
    if (!runId) return;
    const refreshGeneration = eventStream.runLogReadStarted(runId, logMode);
    fetchLogsAfter(runId, 0, isCurrent)
      .then((all) => {
        if (!isCurrent() || all === null) return;
        storedSeqRef.current = Math.max(storedSeqRef.current, maxSeq(all));
        setLines((prev) => mergeLogLines(prev, all));
        setLoaded(true);
        eventStream.runLogReadSettled(runId, refreshGeneration, logMode);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err);
          // Keep the reader active so the acknowledged catch-up (or offline poll) can retry
          // the initial request from sequence zero.
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [runId, logMode]);

  // Live lines from the event stream. They are buffered and applied once per animation frame, so a
  // fast stream does not re-render the transcript for every event. mergeLogLines sorts and drops
  // duplicates by seq, so a batch landing beside a catch-up read stays exact. Changing run or
  // unmounting drops what is still queued: those lines belong to the old run.
  useEffect(() => {
    if (!runId) return;
    const batcher = createFrameBatcher<LogLine>((batch) => setLines((prev) => mergeLogLines(prev, batch)));
    batcherRef.current = batcher;
    const unsubscribe = subscribe((ev) => {
      if (ev.type !== 'run.log' || !Array.isArray(ev.data)) return;
      batcher.push((ev.data as LogLine[]).filter((line) => line.run_id === runId));
    });
    return () => {
      unsubscribe();
      batcher.cancel();
      if (batcherRef.current === batcher) batcherRef.current = null;
    };
  }, [runId]);

  // When the run ends, apply what is queued at once so the final state is exact.
  useEffect(() => {
    if (!active) batcherRef.current?.flush();
  }, [active]);

  const catchUp = async (requestOwner: CatchUpOwner | null, afterSubscription = false): Promise<void> => {
    if (!requestOwner || !isOwnerCurrent(requestOwner)) return;
    // Slow polls may outlast the polling interval. Let the existing read finish and merge its
    // response; a post-ack read queues behind it so a pre-ack poll cannot prove recovery.
    if (requestOwner.inFlight) {
      if (afterSubscription) requestOwner.queuedAfterSubscription = true;
      await requestOwner.inFlight;
      return;
    }
    const refreshGeneration = eventStream.runLogReadStarted(requestOwner.runId, requestOwner.mode, afterSubscription);
    const request = (async () => {
      try {
        const more = await fetchLogsAfter(
          requestOwner.runId,
          storedSeqRef.current,
          () => isOwnerCurrent(requestOwner),
        );
        if (!isOwnerCurrent(requestOwner) || more === null) return;
        storedSeqRef.current = Math.max(storedSeqRef.current, maxSeq(more));
        if (more.length > 0) setLines((prev) => mergeLogLines(prev, more));
        setError(null);
        setLoaded(true);
        eventStream.runLogReadSettled(requestOwner.runId, refreshGeneration, requestOwner.mode);
      } catch {
        // Live mode disables fallback polling, so retry a failed acknowledged catch-up on this
        // connection. The epoch check prevents a retry from a superseded socket or run.
        if (afterSubscription && liveRef.current && isOwnerCurrent(requestOwner)) {
          if (requestOwner.retryTimer !== null) window.clearTimeout(requestOwner.retryTimer);
          const timer = window.setTimeout(() => {
            if (requestOwner.retryTimer !== timer) return;
            requestOwner.retryTimer = null;
            if (isOwnerCurrent(requestOwner) && liveRef.current) void catchUp(requestOwner, true);
          }, POLL_MS);
          requestOwner.retryTimer = timer;
        }
      }
    })();
    requestOwner.inFlight = request;
    try {
      await request;
    } finally {
      if (requestOwner.inFlight === request) requestOwner.inFlight = null;
    }
    if (requestOwner.queuedAfterSubscription) {
      requestOwner.queuedAfterSubscription = false;
      if (isOwnerCurrent(requestOwner)) await catchUp(requestOwner, true);
    }
  };

  // The server sends a run's log lines only to a socket that asked for them. Hold the watch for this
  // run and note when the server confirms it.
  useEffect(() => {
    setSubscribedRunId(null);
    if (!runId) return;
    const w = watch({ run_id: runId });
    let cancelled = false;
    void w.ready.then(() => {
      if (!cancelled) setSubscribedRunId(runId);
    });
    return () => {
      cancelled = true;
      w.release();
    };
  }, [runId]);

  // Lines emitted before the watch took effect are never replayed, so fetch them. This waits for
  // the initial load and the confirmation: an earlier catch-up would read a log that is not loaded
  // yet and pick up only the first page.
  useEffect(() => {
    if (loaded && live && subscribedRunId === runId) void catchUp(owner, true);
    // catchUp only reads runId and refs, so the effect's own deps are enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, live, subscribedRunId, runId, connectionGeneration]);

  // Poll while the run is active and the stream is not delivering.
  useEffect(() => {
    if (!runId || !loaded || !active || live) return;
    const timer = window.setInterval(() => void catchUp(owner), POLL_MS);
    return () => window.clearInterval(timer);
    // catchUp only reads runId and refs, so the effect's own deps are enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, active, live, runId, connectionGeneration]);

  return { lines, loading: !!runId && !loaded && !error, error: error ? (error as Error) : undefined };
}

/**
 * The logs of several runs by run id. Finished runs are read once and cached (a run's end
 * refreshes them, see events.ts); the live run, if any, streams through `useRunLogLines`.
 */
export function useRunLogsMap(runIds: string[], liveRunId?: string): Record<string, LogLine[]> {
  const finished = runIds.filter((id) => id !== liveRunId);
  const results = useQueries({
    queries: finished.map((id) => ({
      queryKey: keys.runLogs(id),
      queryFn: () => fetchAllLogs(id),
      staleTime: Infinity,
    })),
  });
  const live = useRunLogLines(liveRunId, true);

  // When the live run ends, its lines stay on screen until the finished-run read arrives, so the
  // transcript does not blink empty in between.
  const lastLive = useRef<Record<string, LogLine[]>>({});
  if (liveRunId && live.lines.length > 0) lastLive.current[liveRunId] = live.lines;

  const out: Record<string, LogLine[]> = {};
  finished.forEach((id, i) => {
    const data = results[i]?.data;
    const kept = lastLive.current[id];
    if (data && (!kept || data.length >= kept.length)) out[id] = data;
    else if (kept) out[id] = kept;
  });
  if (liveRunId) out[liveRunId] = live.lines;
  return out;
}
