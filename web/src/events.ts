// The single event stream. One WebSocket to /api/v1/ws feeds every subscriber, reconnects with
// backoff (1s doubling to 5s) and resumes from the last stored event ID. Pages can also watch a
// run's log or a conversation's chat: the server then sends those events only to this socket.
import { useSyncExternalStore } from 'react';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { ApiError, getStats } from './api';
import { keys } from './keys';
import type { OnettEvent, WsClientMessage, WsServerMessage } from './types';

export type LiveStatus = 'live' | 'reconnecting';

export type WatchTarget = { run_id: string } | { conversation_id: string };
export type RunLogMode = 'live' | 'finished';
export type RunLogTarget = { runId: string; mode: RunLogMode };

const runLogKey = ({ runId, mode }: RunLogTarget) => `${mode}:${runId}`;

export interface Watch {
  /** Resolves when the server confirms the subscription. Never resolves if released first. */
  ready: Promise<void>;
  /** Lets go of the watch. Returned at once, so an unmount before `ready` can still clean up. */
  release: () => void;
}

type Listener = (ev: OnettEvent) => void;

interface WatchEntry {
  key: string;
  target: WatchTarget;
  // How many Watch handles hold this entry. The subscription ends when the last one is released.
  count: number;
  // True when this entry's subscribe was sent in the current socket's open. Only those gate the
  // live status: a watch added on an open socket is covered by its own `ready` instead.
  gated: boolean;
  // True once the server has confirmed this entry's own subscribe on the current socket.
  acked: boolean;
  waiters: Array<() => void>;
}

const MIN_BACKOFF_MS = 1_000;
// A retry is one small request to a self-hosted daemon, so the cap stays low: a longer one only
// leaves the UI disconnected for that long after the daemon comes back.
const MAX_BACKOFF_MS = 5_000;

function watchKey(target: WatchTarget): string {
  return 'run_id' in target ? `run:${target.run_id}` : `conversation:${target.conversation_id}`;
}

export class EventStream {
  private socket: WebSocket | null = null;
  // True between a socket's open and its close. Only then can frames be sent.
  private open = false;
  private queryClient: QueryClient | null = null;
  // Set by the first successful open and kept across stop()/start(), so any later open is a reconnect.
  private everConnected = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private lastId = 0;
  private running = false;
  private status: LiveStatus = 'reconnecting';
  private connectionGeneration = 0;
  private stale = false;
  private refreshGeneration = 0;
  private refreshQueries: Set<string> | null = null;
  private refreshSucceeded = new Set<string>();
  private refreshPendingRunLogs = new Set<string>();
  private refreshRunLogReads = new Map<string, { generation: number; settled: boolean }>();
  private visibleRunLogs = new Set<string>();
  private refreshFetchOwners = new Map<string, number>();
  private refreshRouteChanging = false;
  private unsubscribeQueryCache: (() => void) | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly statusListeners = new Set<() => void>();
  private readonly watches = new Map<string, WatchEntry>();
  // Subscribe frames sent on the current socket that the server has not answered yet, per key, in
  // send order. The server answers in order, so the first unanswered one is the next reply. This
  // stops a reply to an earlier watch on the same run from acknowledging a later one.
  private readonly pendingSubscribes = new Map<string, WatchEntry[]>();

  /** Starts the stream. Only call it while signed in: the session cookie is what authenticates it. */
  start(queryClient: QueryClient): void {
    if (this.running) return;
    this.queryClient = queryClient;
    this.unsubscribeQueryCache?.();
    this.unsubscribeQueryCache = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'observerAdded' && this.refreshQueries && event.query.isActive()) {
        const query = event.query;
        const hash = query.queryHash;
        if (!this.refreshQueries.has(hash)) this.refreshRouteChanging = false;
        const needsRefresh = !this.refreshQueries.has(hash)
          || (!this.refreshSucceeded.has(hash) && query.state.fetchStatus !== 'fetching');
        this.refreshQueries.add(hash);
        if (query.state.fetchStatus === 'fetching' || query.state.fetchStatus === 'paused') this.ownRefreshFetch(hash);
        if (needsRefresh) {
          // Navigation can mount a query after the reconnect's initial invalidation batch. Fetch
          // that route too, so the warning follows the view the owner is looking at now.
          void queryClient.invalidateQueries({ predicate: (candidate) => candidate.queryHash === hash }, { throwOnError: true })
            .catch(() => {
              // Keep the warning until a later successful fetch of this active query.
            });
        }
      }
      if (event.type === 'observerRemoved' && this.refreshQueries && !event.query.isActive()) {
        this.refreshRouteChanging = true;
        // Query observers are removed in passive-effect cleanup, after the router's layout-phase
        // route signal. Let the committed destination register its observers before checking it.
        queueMicrotask(() => {
          if (!this.refreshQueries) return;
          this.refreshRouteChanging = false;
          this.finishRefreshIfReady();
        });
      }
      if (event.type === 'updated' && event.action.type === 'fetch' && this.refreshQueries) {
        this.ownRefreshFetch(event.query.queryHash);
      } else if (event.type === 'updated' && event.action.type === 'success' && !event.action.manual) {
        const hash = event.query.queryHash;
        if (this.refreshFetchOwners.get(hash) === this.refreshGeneration) {
          this.refreshFetchOwners.delete(hash);
          this.refreshSucceeded.add(hash);
          // Conversation responses can introduce run IDs whose log queries mount on the next
          // React render. Let Chat commit those dependent observers before checking readiness.
          const runLogs = this.unobservedRunLogs(event.query);
          if (runLogs.length > 0) {
            runLogs.forEach((target) => this.refreshPendingRunLogs.add(runLogKey(target)));
            this.refreshRouteChanging = true;
          }
          // Run Detail can switch from its live log reader to the finished-log query after the
          // refreshed run response commits. Reserve that dependency before readiness is checked,
          // including when the live catch-up already completed earlier in this reconnect.
          if (event.query.queryKey?.[0] === 'run'
            && typeof event.query.queryKey[1] === 'string'
            && this.visibleRunLogs.has(runLogKey({ runId: event.query.queryKey[1], mode: 'live' }))) {
            const run = event.query.state.data as { status?: string } | undefined;
            if (run?.status && run.status !== 'starting' && run.status !== 'running') {
              this.refreshPendingRunLogs.add(runLogKey({ runId: event.query.queryKey[1], mode: 'finished' }));
            }
          }
          if (event.query.queryKey?.[0] === 'run-logs' && typeof event.query.queryKey[1] === 'string') {
            this.refreshPendingRunLogs.delete(runLogKey({ runId: event.query.queryKey[1], mode: 'finished' }));
          }
        }
      }
      // Observer removal precedes destination observer addition. Wait for the route's commit
      // signal before deciding whether the destination view has fresh data.
      if (event.type !== 'observerRemoved') this.finishRefreshIfReady();
    });
    this.running = true;
    window.addEventListener('online', this.retryNow);
    document.addEventListener('visibilitychange', this.retryNow);
    this.connect();
  }

  stop(): void {
    this.running = false;
    this.unsubscribeQueryCache?.();
    this.unsubscribeQueryCache = null;
    this.refreshQueries = null;
    this.refreshSucceeded.clear();
    this.refreshPendingRunLogs.clear();
    this.refreshRunLogReads.clear();
    this.visibleRunLogs.clear();
    this.refreshFetchOwners.clear();
    this.refreshRouteChanging = false;
    window.removeEventListener('online', this.retryNow);
    document.removeEventListener('visibilitychange', this.retryNow);
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const socket = this.socket;
    // Clear the reference first: the close event fires later, and onclose ignores a socket that is
    // no longer this.socket.
    this.socket = null;
    this.open = false;
    this.pendingSubscribes.clear();
    socket?.close();
    this.attempt = 0;
    this.setStatus('reconnecting');
  }

  getStatus(): LiveStatus {
    return this.status;
  }

  getConnectionGeneration(): number {
    return this.connectionGeneration;
  }

  isStale(): boolean {
    return this.stale;
  }

  /** Marks the router's destination view as mounted so reconnect readiness uses its queries. */
  routeSettled(runLogs?: readonly RunLogTarget[]): void {
    if (runLogs) this.visibleRunLogs = new Set(runLogs.map(runLogKey));
    else this.visibleRunLogs.clear();
    if (!this.refreshQueries) return;
    if (runLogs) {
      const visible = new Set(runLogs.map(runLogKey));
      for (const id of this.refreshPendingRunLogs) if (!visible.has(id)) this.refreshPendingRunLogs.delete(id);
    } else {
      this.refreshPendingRunLogs.clear();
    }
    // The shell reports every committed route, even when the preceding route signal or observer
    // cleanup already settled. Always scope pending log reads to that destination.
    this.refreshRouteChanging = false;
    this.finishRefreshIfReady();
  }

  runLogReadStarted(runId: string, mode: RunLogMode = 'live', afterSubscription = false): number | null {
    if (!this.refreshQueries) return null;
    // Polls and the initial read can finish before this socket's subscription takes effect.
    // Only the catch-up started after the current acknowledgement proves the live log is current.
    if (!afterSubscription && mode === 'live') return null;
    const key = runLogKey({ runId, mode });
    // A terminal Run Detail switches from the live reader to the cached finished-log query.
    // The visible reader owns readiness, so a failed live catch-up must not pin recovery once
    // the finished read has taken its place (or vice versa).
    const supersededKey = runLogKey({ runId, mode: mode === 'live' ? 'finished' : 'live' });
    this.refreshPendingRunLogs.delete(supersededKey);
    const existing = this.refreshRunLogReads.get(key);
    if (existing?.generation === this.refreshGeneration) return this.refreshGeneration;
    this.refreshRunLogReads.set(key, { generation: this.refreshGeneration, settled: false });
    this.refreshPendingRunLogs.add(key);
    return this.refreshGeneration;
  }

  /** Keeps reconnect readiness tied to the log mode the committed view currently renders. */
  runLogViewChanged(runId: string | undefined, mode: RunLogMode = 'live'): void {
    if (!runId) {
      this.visibleRunLogs.clear();
      this.refreshPendingRunLogs.clear();
      this.finishRefreshIfReady();
      return;
    }
    const key = runLogKey({ runId, mode });
    const supersededKey = runLogKey({ runId, mode: mode === 'live' ? 'finished' : 'live' });
    this.visibleRunLogs.delete(supersededKey);
    this.visibleRunLogs.add(key);
    if (!this.refreshQueries) return;
    this.refreshPendingRunLogs.delete(supersededKey);
    const read = this.refreshRunLogReads.get(key);
    if (!read || read.generation !== this.refreshGeneration || read.settled) this.refreshPendingRunLogs.add(key);
    this.finishRefreshIfReady();
  }

  runLogReadSettled(runId: string, generation: number | null, mode: RunLogMode = 'live'): void {
    if (generation === null || generation !== this.refreshGeneration || !this.refreshQueries) return;
    const key = runLogKey({ runId, mode });
    const read = this.refreshRunLogReads.get(key);
    if (read?.generation !== generation) return;
    read.settled = true;
    this.refreshPendingRunLogs.delete(key);
    this.finishRefreshIfReady();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * Asks the server to send one run's log or one conversation's chat tokens to this tab. Watches
   * on the same target share one subscription.
   */
  watch(target: WatchTarget): Watch {
    const key = watchKey(target);
    let entry = this.watches.get(key);
    if (!entry) {
      entry = { key, target, count: 0, gated: false, acked: false, waiters: [] };
      this.watches.set(key, entry);
      this.sendSubscribe(entry);
    }
    const held = entry;
    held.count += 1;
    let released = false;
    const ready = new Promise<void>((resolve) => {
      if (held.acked) resolve();
      else held.waiters.push(resolve);
    });
    return {
      ready,
      release: () => {
        if (released) return;
        released = true;
        held.count -= 1;
        if (held.count > 0) return;
        this.watches.delete(held.key);
        if (this.open) this.send({ kind: 'unsubscribe', ...held.target });
        this.refreshStatus();
      },
    };
  }

  private setStatus(next: LiveStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) listener();
  }

  private setStale(next: boolean): void {
    if (this.stale === next) return;
    this.stale = next;
    for (const listener of this.statusListeners) listener();
  }

  private finishRefreshIfReady(): void {
    if (!this.refreshQueries || !this.queryClient) return;
    if (this.refreshRouteChanging) return;
    const queries = this.queryClient.getQueryCache().getAll();
    const active = queries.filter((query) => query.isActive());
    if (this.refreshPendingRunLogs.size > 0) return;
    for (const query of active) {
      this.refreshQueries.add(query.queryHash);
    }
    for (const hash of this.refreshQueries) {
      if (!active.some((query) => query.queryHash === hash)) {
        this.refreshQueries.delete(hash);
        this.refreshSucceeded.delete(hash);
        this.refreshFetchOwners.delete(hash);
      }
    }
    const ready = active.length > 0 && active.every((query) => this.refreshSucceeded.has(query.queryHash)
      && query.state.status === 'success' && !query.state.isInvalidated);
    if (!ready) return;
    this.refreshQueries = null;
    this.refreshSucceeded.clear();
    this.setStale(false);
  }

  private ownRefreshFetch(hash: string): void {
    this.refreshFetchOwners.set(hash, this.refreshGeneration);
    this.refreshSucceeded.delete(hash);
  }

  private unobservedRunLogs(query: { queryKey: QueryKey; state: { data: unknown } }): RunLogTarget[] {
    const kind = query.queryKey?.[0];
    if (kind !== 'conversation' && kind !== 'task-conversation') return [];
    const data = query.state.data as {
      messages?: Array<{ run_id?: string }>;
      conversation?: { active_run_id?: string; busy?: boolean };
      runs?: Array<{ id?: string }>;
      live_run_id?: string;
    } | undefined;
    const liveRunId = kind === 'conversation'
      ? (data?.conversation?.busy ? data.conversation.active_run_id : undefined)
      : data?.live_run_id;
    const runIds = new Set([
      ...(data?.messages ?? []).map((message) => message.run_id),
      ...(data?.runs ?? []).map((run) => run.id),
      liveRunId,
    ].filter((id): id is string => !!id));
    if (runIds.size === 0) return [];
    const observed = new Set(this.queryClient?.getQueryCache().getAll()
      .filter((candidate) => candidate.isActive() && candidate.queryKey?.[0] === 'run-logs')
      .map((candidate) => candidate.queryKey?.[1]) ?? []);
    return [...runIds].map((runId) => ({ runId, mode: runId === liveRunId ? 'live' as const : 'finished' as const }))
      .filter((target) => !observed.has(target.runId)
        && this.refreshRunLogReads.get(runLogKey(target))?.settled !== true);
  }

  // Live when the socket is open and every gated watch is confirmed (or released). Components run
  // their catch-up fetch when this turns live, so after a reconnect it must not turn live before the
  // re-sent subscriptions are in effect. A watch added on an open socket is not gated, so it never
  // holds the status back.
  private refreshStatus(): void {
    let live = this.open;
    if (live) {
      for (const entry of this.watches.values()) {
        if (entry.gated && !entry.acked) {
          live = false;
          break;
        }
      }
    }
    this.setStatus(live ? 'live' : 'reconnecting');
  }

  private send(msg: WsClientMessage): void {
    this.socket?.send(JSON.stringify(msg));
  }

  private sendSubscribe(entry: WatchEntry): void {
    if (!this.open) return;
    // A subscribe on this socket is unconfirmed until its own subscribed arrives. An acked flag
    // left over from an earlier socket must not count.
    entry.acked = false;
    const queue = this.pendingSubscribes.get(entry.key) ?? [];
    queue.push(entry);
    this.pendingSubscribes.set(entry.key, queue);
    this.send({ kind: 'subscribe', ...entry.target });
  }

  // Skips the rest of a backoff wait when the network returns or the tab is shown again. Browsers
  // throttle timers in background tabs, so a wait that started there can run far past its delay.
  private readonly retryNow = (): void => {
    if (this.timer === null || document.visibilityState !== 'visible') return;
    clearTimeout(this.timer);
    this.timer = null;
    this.attempt = 0;
    this.connect();
  };

  private connect(): void {
    if (!this.running) return;

    // The browser sends the session cookie with the WebSocket upgrade, so the URL carries no
    // credential. The scheme follows the page, so an https page uses wss:.
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const query = this.lastId > 0 ? `?after=${this.lastId}` : '';
    const socket = new WebSocket(`${scheme}//${location.host}/api/v1/ws${query}`);
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      const reconnected = this.everConnected;
      this.everConnected = true;
      this.attempt = 0;
      this.open = true;
      // The server knows no subscriptions on a new socket, so every live watch is sent again.
      for (const entry of this.watches.values()) {
        entry.gated = true;
        this.sendSubscribe(entry);
      }
      this.refreshStatus();
      // Events sent during the outage are not replayed (live-only ones never are), so refetch
      // every query once rather than trust the cache.
      if (reconnected) {
        const generation = this.refreshGeneration;
        const client = this.queryClient;
        this.refreshQueries = new Set(client?.getQueryCache().getAll()
          .filter((query) => query.isActive()).map((query) => query.queryHash) ?? []);
        this.refreshSucceeded.clear();
        this.refreshPendingRunLogs.clear();
        this.refreshRunLogReads.clear();
        this.refreshFetchOwners.clear();
        this.refreshPendingRunLogs = new Set(this.visibleRunLogs);
        this.refreshRouteChanging = false;
        for (const query of client?.getQueryCache().getAll() ?? []) {
          if (query.isActive() && (query.state.fetchStatus === 'fetching' || query.state.fetchStatus === 'paused')) {
            this.ownRefreshFetch(query.queryHash);
          }
        }
        const refresh = client?.invalidateQueries(undefined, { throwOnError: true });
        void refresh?.then(() => {
          if (this.open && generation === this.refreshGeneration) this.finishRefreshIfReady();
        }).catch(() => {
          // Keep the warning until the active view's queries succeed.
        });
      }
    };
    socket.onmessage = (message) => this.handle(message);
    // Browsers fire error and then close for a failed connect, so the retry is scheduled here only.
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.open = false;
      this.pendingSubscribes.clear();
      for (const entry of this.watches.values()) entry.acked = false;
      if (this.everConnected) {
        this.refreshGeneration += 1;
        this.connectionGeneration += 1;
        this.statusListeners.forEach((listener) => listener());
        const superseded = new Set([...this.refreshFetchOwners]
          .filter(([, generation]) => generation === this.refreshGeneration - 1)
          .map(([hash]) => hash));
        this.refreshQueries = null;
        this.refreshSucceeded.clear();
        this.refreshPendingRunLogs.clear();
        this.refreshRunLogReads.clear();
        this.refreshFetchOwners.clear();
        this.refreshRouteChanging = false;
        this.setStale(true);
        // A request from this connection must not update the cache and satisfy a later
        // connection's refresh. Leave unrelated first loads alone.
        if (superseded.size > 0) void this.queryClient?.cancelQueries?.({ predicate: (query) => superseded.has(query.queryHash) });
      }
      this.refreshStatus();
      if (this.running) void this.recover();
    };
  }

  /** Checks the session (a 401 stops the stream) and schedules the next connect attempt. */
  private async recover(): Promise<void> {
    try {
      await getStats();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        this.stop();
        return;
      }
      // Any other failure (server down) falls through to the backoff below.
    }
    if (!this.running) return;
    const delay = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** this.attempt);
    this.attempt += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, delay);
  }

  private handle(message: MessageEvent<string>): void {
    let msg: WsServerMessage;
    try {
      msg = JSON.parse(message.data) as WsServerMessage;
    } catch {
      return;
    }
    switch (msg.kind) {
      case 'event':
        this.deliver(msg.event);
        return;
      case 'subscribed':
        this.acknowledge(msg.run_id, msg.conversation_id);
        return;
      case 'error':
        // The server refused a frame. Nothing to deliver; the watch it named stays unconfirmed.
        console.error('onett stream refused a frame', msg.message);
        return;
      default:
        // unsubscribed: the client already dropped the watch when it released it.
        return;
    }
  }

  private deliver(ev: OnettEvent): void {
    if (typeof ev.id === 'number' && ev.id > this.lastId) this.lastId = ev.id;
    for (const listener of [...this.listeners]) {
      try {
        listener(ev);
      } catch (err) {
        console.error('onett event listener failed', err);
      }
    }
  }

  private acknowledge(runId: string | undefined, conversationId: string | undefined): void {
    const key = runId ? `run:${runId}` : conversationId ? `conversation:${conversationId}` : null;
    if (key === null) return;
    const queue = this.pendingSubscribes.get(key);
    const sent = queue?.shift();
    if (queue && queue.length === 0) this.pendingSubscribes.delete(key);
    // Only the entry that sent this subscribe is confirmed. A watch released meanwhile has no
    // entry any more, so its reply is dropped.
    if (!sent || this.watches.get(key) !== sent) return;
    sent.acked = true;
    for (const resolve of sent.waiters) resolve();
    sent.waiters = [];
    this.refreshStatus();
  }
}

export const eventStream = new EventStream();

export function subscribe(listener: Listener): () => void {
  return eventStream.subscribe(listener);
}

/** Watches one run or conversation on the shared stream. See EventStream.watch. */
export function watch(target: WatchTarget): Watch {
  return eventStream.watch(target);
}

export function useLiveStatus(): LiveStatus {
  return useSyncExternalStore(
    (listener) => eventStream.onStatus(listener),
    () => eventStream.getStatus(),
    () => 'reconnecting' as LiveStatus,
  );
}

export function useLiveConnectionGeneration(): number {
  return useSyncExternalStore(
    (listener) => eventStream.onStatus(listener),
    () => eventStream.getConnectionGeneration(),
    () => 0,
  );
}

export function useStaleStatus(): boolean {
  return useSyncExternalStore(
    (listener) => eventStream.onStatus(listener),
    () => eventStream.isStale(),
    () => false,
  );
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener);
      window.addEventListener('offline', listener);
      return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/** The query keys an event makes stale. Live-only events (run.log, chat.delta) refetch nothing. */
export function keysFor(ev: OnettEvent): QueryKey[] {
  const out: QueryKey[] = [];
  const add = (...queryKeys: QueryKey[]) => out.push(...queryKeys);
  const taskId = ev.task_id || undefined;
  const runId = ev.run_id || undefined;

  if (ev.type.startsWith('task.')) {
    add(keys.tasksAll, keys.stats, keys.goalsDetailAll);
    if (ev.type === 'task.updated') add(keys.problemsAll);
    if (taskId) add(keys.task(taskId));
  } else if (ev.type === 'run.updated') {
    add(keys.runsAll, keys.stats);
    if (runId) add(keys.run(runId), keys.runLogs(runId));
    if (taskId) add(keys.task(taskId));
    add(keys.conversationsAll, keys.taskConversationsAll, keys.agentConversations);
  } else if (ev.type.startsWith('approval.')) {
    add(keys.approvalsAll, keys.stats);
    if (taskId) add(keys.task(taskId));
  } else if (ev.type === 'deploy.updated') {
    add(keys.deploymentsAll);
  } else if (ev.type === 'goal.updated') {
    add(keys.goalsAll, keys.problemsAll);
    const data = ev.data as { id?: unknown } | undefined;
    if (typeof data?.id === 'string') add(keys.goal(data.id));
  } else if (ev.type === 'signal.new') {
    add(keys.signalsAll);
  } else if (ev.type === 'friction.reported' || ev.type === 'issue.filed') {
    add(keys.frictionAll);
  } else if (ev.type === 'chat.message') {
    add(keys.conversationsAll);
    const data = ev.data as { conversation_id?: unknown } | undefined;
    if (typeof data?.conversation_id === 'string') add(keys.conversation(data.conversation_id));
    // A task agent's messages live in the same table, and the event does not say which task owns them.
    add(keys.taskConversationsAll, keys.agentConversations);
  } else if (ev.type === 'conversation.updated') {
    const data = ev.data as { task_id?: unknown } | undefined;
    if (typeof data?.task_id === 'string') add(keys.taskConversation(data.task_id));
    add(keys.agentConversations);
  } else if (ev.type === 'pr.opened' || ev.type === 'pr.merged') {
    add(keys.tasksAll);
    if (taskId) add(keys.task(taskId));
  } else if (ev.type === 'loop.error') {
    add(keys.loopsAll, keys.problemsAll);
  } else if (ev.type === 'notification') {
    add(keys.problemsAll);
  } else if (ev.type === 'trigger.updated' || ev.type === 'trigger.deleted') {
    add(keys.triggersAll);
    const data = ev.data as { id?: unknown } | undefined;
    if (typeof data?.id === 'string') add(keys.trigger(data.id));
    // A deleted trigger takes its firings with it.
    if (ev.type === 'trigger.deleted') add(keys.triggerFiringsAll);
  } else if (ev.type === 'trigger.fired') {
    add(keys.triggersAll, keys.triggerFiringsAll);
    const data = ev.data as { trigger_id?: unknown } | undefined;
    if (typeof data?.trigger_id === 'string') add(keys.trigger(data.trigger_id));
  } else if (ev.type === 'system') {
    add(keys.control, keys.stats, keys.projectsAll);
  }
  return out;
}

export function invalidateFor(ev: OnettEvent, queryClient: QueryClient): void {
  for (const queryKey of keysFor(ev)) {
    void queryClient.invalidateQueries({ queryKey });
  }
}
