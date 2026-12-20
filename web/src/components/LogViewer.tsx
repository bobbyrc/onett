import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useRunLogLines } from '../runLogs';
import { formatClock, cx } from '../lib/format';
import { parseTime } from '../lib/time';
import { isRawStreamEvent, parseTool } from '../lib/transcript';
import type { LogKind, LogLine } from '../types';
import { ErrorLine } from './ErrorLine';
import { JumpToLatest } from './JumpToLatest';
import { StateMark } from './StateMark';

const TOOL_RESULT_PREVIEW_LINES = 3;
/** Within this many pixels of the bottom, the view counts as at the end. */
const AT_END_SLACK = 24;

const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= AT_END_SLACK;

/** What a parent can ask of the log. */
export interface LogViewerHandle {
  /** Scrolls to a line, turns Follow off, marks the line and moves focus to it. */
  scrollToSeq: (seq: number) => void;
}

/**
 * A run's output; the paging, live stream and polling live in `useRunLogLines`. `onProblemSeq`
 * hears the seq of the last error or denial line (undefined when there is none), so the page can
 * offer "Show in log".
 */
export const LogViewer = forwardRef<LogViewerHandle, { runId: string; active: boolean; onProblemSeq?: (seq: number | undefined) => void }>(function LogViewer(
  { runId, active, onProblemSeq },
  ref,
) {
  const { lines: all, loading, error } = useRunLogLines(runId, active);
  // Raw agent stream events (tool_progress heartbeats and the like) mean nothing to a reader.
  const lines = useMemo(() => all.filter((l) => !(l.kind === 'system' && isRawStreamEvent(l.text))), [all]);
  const loaded = !loading && !error;
  // The newest line when the log first loaded; lines after it arrived while the reader watched.
  const [base, setBase] = useState<number | null>(null);
  if (loaded && base === null) setBase(lines.length > 0 ? lines[lines.length - 1].seq : -1);
  // Follow comes from the scroll position: at the end it is on, scrolled away it is off. All of
  // that lives here, so the log never pulls a reader away from the line they scrolled to.
  const [follow, setFollow] = useState(true);
  const [away, setAway] = useState(false); // not at the end (only read while Follow is off)
  const [awayFrom, setAwayFrom] = useState(0); // how many lines there were when Follow turned off
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  // The line "Show in log" jumped to: marked until the reader returns to the latest line. `n`
  // changes on every jump so asking for the same line twice still moves focus.
  const [target, setTarget] = useState<{ seq: number; n: number } | null>(null);
  const [marked, setMarked] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // True while the page's own pin to the bottom is in flight, so its scroll event is not read as the reader's.
  const pinning = useRef(false);
  const linesRef = useRef(lines.length);
  linesRef.current = lines.length;

  const pinToEnd = () => {
    const el = bodyRef.current;
    if (!el) return;
    pinning.current = true;
    el.scrollTop = el.scrollHeight;
    // The scroll event from the assignment fires before the next frame.
    requestAnimationFrame(() => {
      pinning.current = false;
    });
  };

  const stopFollowing = () => {
    setFollow((was) => {
      if (was) setAwayFrom(linesRef.current);
      return false;
    });
  };

  // Follow: keep the view pinned to the newest line.
  useEffect(() => {
    if (follow) pinToEnd();
  }, [lines, follow]);

  // New lines grow the log under a reader who is away; a box unticked at the end may no longer be there.
  useEffect(() => {
    const el = bodyRef.current;
    if (!follow && el) setAway(!atEnd(el));
  }, [lines, follow]);

  const onScroll = () => {
    const el = bodyRef.current;
    if (!el || pinning.current) return;
    if (atEnd(el)) {
      setAway(false);
      setFollow(true);
    } else {
      setAway(true);
      stopFollowing();
    }
  };

  const jumpToLatest = () => {
    setMarked(null);
    setAway(false);
    setFollow(true);
    pinToEnd();
  };

  useImperativeHandle(ref, () => ({
    scrollToSeq: (seq) => {
      stopFollowing();
      setAway(true);
      setMarked(seq);
      setTarget((t) => ({ seq, n: (t?.n ?? 0) + 1 }));
    },
  }));

  // Once the line is marked and rendered: bring it into view and focus it.
  useEffect(() => {
    if (!target) return;
    const row = bodyRef.current?.querySelector<HTMLElement>(`[data-seq="${target.seq}"]`);
    if (!row) return;
    row.scrollIntoView?.({ block: 'center' });
    row.focus({ preventScroll: true });
  }, [target]);

  const problemSeq = useMemo(() => {
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].kind === 'error' || lines[i].kind === 'denial') return lines[i].seq;
    return undefined;
  }, [lines]);
  useEffect(() => {
    onProblemSeq?.(problemSeq);
  }, [problemSeq, onProblemSeq]);

  const toggleExpanded = (seq: number) => {
    // Opening a long result must not be followed by a pull to the bottom.
    stopFollowing();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  };

  return (
    <section className="log-panel" aria-label="Run log">
      <div className="log-toolbar">
        <h2>Log</h2>
        <div className="log-toolbar-end">
          {loaded ? (
            <span className={cx('log-state', active ? (follow ? 'is-live' : 'is-held') : 'is-ended')}>
              {active ? <StateMark tone={follow ? 'info' : 'muted'} live={follow} /> : null}
              {active ? (follow ? 'Live' : 'Paused here') : 'Ended'}
            </span>
          ) : null}
          <span className="log-count muted">
            {lines.length} {lines.length === 1 ? 'line' : 'lines'}
          </span>
          <label className="toggle">
            <input type="checkbox" checked={follow} onChange={(event) => (event.target.checked ? jumpToLatest() : stopFollowing())} />
            Follow
          </label>
        </div>
      </div>
      {error ? <ErrorLine error={error} /> : null}
      {!error && !loaded ? <p className="muted">Loading log…</p> : null}
      <div className="log" ref={bodyRef} onScroll={onScroll} tabIndex={0} role="log" aria-label={`Output of run ${runId}`}>
        {loaded && lines.length === 0 ? (
          <p className="log-empty muted">
            {active ? 'No output yet. Lines appear here as the agent works.' : 'This run left no output.'}
          </p>
        ) : null}
        {lines.map((line) => (
          <LogRow
            key={line.seq}
            line={line}
            marked={marked === line.seq}
            fresh={base !== null && line.seq > base}
            expanded={expanded.has(line.seq)}
            onToggle={() => toggleExpanded(line.seq)}
          />
        ))}
        {active && loaded ? (
          <div className="log-tail" aria-hidden="true">
            <StateMark tone="info" live /> waiting for the next line
          </div>
        ) : null}
      </div>
      {!follow && away ? <JumpToLatest className="log-jump" unread={Math.max(0, lines.length - awayFrom)} onClick={jumpToLatest} /> : null}
    </section>
  );
});

/** The marker on a tool_use line: a small drawn chevron, in the run colour. */
function Chevron() {
  return (
    <svg className="log-chevron" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false">
      <polyline points="3,2 7,5 3,8" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function LogRow({
  line,
  marked,
  fresh,
  expanded,
  onToggle,
}: {
  line: LogLine;
  marked: boolean;
  fresh: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const kind: LogKind = line.kind;
  const textLines = line.text.split('\n');
  // A tool call reads as "Name: main argument", as in the chat transcript; "show more" gives the full input.
  const tool = kind === 'tool_use' ? parseTool(line.text) : undefined;
  const summary = tool && tool.arg ? `${tool.name}: ${tool.arg}` : line.text;
  const base = expanded ? line.text : summary;
  const baseLines = summary.split('\n');
  const collapsible =
    (kind === 'tool_result' && textLines.length > TOOL_RESULT_PREVIEW_LINES) ||
    (tool !== undefined && (summary !== line.text || baseLines.length > TOOL_RESULT_PREVIEW_LINES));
  const shown =
    collapsible && !expanded && kind === 'tool_result'
      ? textLines.slice(0, TOOL_RESULT_PREVIEW_LINES).join('\n')
      : collapsible && !expanded
        ? baseLines.slice(0, TOOL_RESULT_PREVIEW_LINES).join('\n')
        : base;
  const time = parseTime(line.time);
  const text = <pre>{shown}</pre>;

  return (
    <div className={cx('log-line', `kind-${kind}`, marked && 'is-marked', fresh && 'is-new')} data-seq={line.seq} tabIndex={-1}>
      <span className="gutter">{time ? formatClock(time) : ''}</span>
      <div className="log-body">
        {kind === 'denial' ? <span className="log-denied">Denied</span> : null}
        {kind === 'prompt' ? <span className="log-label">Prompt</span> : null}
        {kind === 'owner' ? <span className="log-label">You</span> : null}
        {kind === 'tool_use' ? (
          <div className="log-tool">
            <Chevron />
            {text}
          </div>
        ) : (
          text
        )}
        {collapsible ? (
          <button type="button" className="link-button" onClick={onToggle}>
            {expanded ? 'show less' : 'show more'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
