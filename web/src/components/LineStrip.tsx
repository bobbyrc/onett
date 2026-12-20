// The line: nine stages with live counts and, opened, the track of task tokens under them.
// One object, top to bottom: the row (always there), the track (when open), the list of the tasks
// at the chosen stage (when a stage is chosen).
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cx } from '../lib/format';
import { STAGES, stageCounts, type LineToken, type StageKey } from '../lib/line';
import { LineEvents } from '../lib/lineEvents';
import { LineTrack } from './LineTrack';
import { Shape } from './Shape';
import './LineStrip.css';

const ICON: Record<StageKey, ReactNode> = {
  queued: <path d="M4 6h12M4 10h12M4 14h8" />,
  run: <path d="M11 2 4 11h5l-1 7 7-9h-5z" />,
  pr: (
    <>
      <circle cx="6" cy="5" r="2" />
      <circle cx="6" cy="15" r="2" />
      <circle cx="14" cy="15" r="2" />
      <path d="M6 7v6M14 13V9a3 3 0 0 0-3-3H9" />
    </>
  ),
  ci: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="m7 10 2 2 4-4" />
    </>
  ),
  review: (
    <>
      <path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z" />
      <circle cx="10" cy="10" r="2.5" />
    </>
  ),
  // The gate: its bars close while a merge waits for you.
  merge: (
    <>
      <path className="gate-post" d="M4 3v14M16 3v14" />
      <path className="gate-bar" d="M4 8h12M4 12h12" />
    </>
  ),
  deploy: <path d="M10 14V3M6 7l4-4 4 4M4 17h12" />,
  health: <path d="M2 10h4l2-5 4 10 2-5h4" />,
  done: <path d="m4 10 4 4 8-9" />,
};

/** What just happened on the line, for the motion. One store per mount, fed after each render. */
function useLineEvents(tokens: LineToken[], ready: boolean) {
  const [store] = useState(() => new LineEvents());
  // Until the lists have answered, an empty token list would use up the store's silent first update.
  useEffect(() => {
    if (ready) store.update(tokens);
  }, [store, tokens, ready]);
  useEffect(() => () => store.dispose(), [store]);
  return useSyncExternalStore(store.subscribe, store.getState);
}

const SPARK_MS = 720;
const SPARK_EASE = 'cubic-bezier(0.6, 0, 0.2, 1)';

/** A task moved on: a spark travels from the stage it left to the one it reached, which then flashes. Decoration only. */
function spark(root: HTMLElement, from: StageKey, to: StageKey, tone: string) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof Element.prototype.animate !== 'function') return;
  const a = root.querySelector(`[data-stage="${from}"] .ib-node`);
  const b = root.querySelector(`[data-stage="${to}"] .ib-node`);
  if (!a || !b) return;
  const ra = a.getBoundingClientRect();
  const rb = b.getBoundingClientRect();
  if (ra.width === 0 || rb.width === 0) return;
  const dot = document.createElement('span');
  dot.className = `line-spark tone-${tone}`;
  dot.setAttribute('aria-hidden', 'true');
  document.body.appendChild(dot);
  const half = 6;
  const at = (x: number, y: number, scale: number) => `translate(${x - half}px, ${y - half}px) scale(${scale})`;
  const anim = dot.animate(
    [
      { transform: at(ra.left + ra.width / 2, ra.top + ra.height / 2, 0.6) },
      { transform: at((ra.left + rb.left) / 2 + ra.width / 2, Math.min(ra.top, rb.top) - 14 + half, 1.4), offset: 0.5 },
      { transform: at(rb.left + rb.width / 2, rb.top + rb.height / 2, 0.6) },
    ],
    { duration: SPARK_MS, easing: SPARK_EASE },
  );
  anim.onfinish = () => {
    dot.remove();
    b.classList.remove('is-hit');
    void (b as HTMLElement).offsetWidth; // restart the flash when a second spark lands
    b.classList.add('is-hit');
  };
  anim.oncancel = () => dot.remove();
}

/** Sends a spark for every task whose stage changed since the last render. A page load is not news. */
function useSparks(tokens: LineToken[], ready: boolean) {
  const root = useRef<HTMLElement>(null);
  const stages = useRef<Map<string, StageKey> | null>(null);
  useEffect(() => {
    if (!ready) return;
    const before = stages.current;
    stages.current = new Map(tokens.map((t) => [t.id, t.stage]));
    if (!before || !root.current) return;
    for (const t of tokens) {
      const from = before.get(t.id);
      if (from && from !== t.stage) spark(root.current, from, t.stage, t.tone);
    }
  }, [tokens, ready]);
  return root;
}

const plural = (n: number) => (n === 1 ? 'task' : 'tasks');

function TaskRow({ t, several, live }: { t: LineToken; several: boolean; live?: boolean }) {
  return (
    <Link className={cx('line-task', `tone-${t.tone}`)} to={`/tasks/${t.id}`}>
      <Shape tone={t.tone} spin={live} />
      <span className="t">{t.title}</span>
      <span className="s">
        {t.words}
        {several ? ` · ${t.project}` : ''}
      </span>
    </Link>
  );
}

export function LineStrip({
  tokens,
  shipped,
  stage,
  onStage,
  open,
  onOpen,
  teaching,
  paused,
  stale,
  ready,
}: {
  tokens: LineToken[];
  shipped: { count: number; capped: boolean } | undefined;
  stage: string;
  onStage: (key: string) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  teaching: boolean;
  paused: boolean;
  stale: boolean;
  ready: boolean;
}) {
  const events = useLineEvents(tokens, ready);
  const root = useSparks(tokens, ready);
  const counts = stageCounts(tokens);
  const tone = stale || paused ? 'muted' : counts.some((c) => c.stopped > 0) ? 'danger' : counts.some((c) => c.waiting > 0) ? 'warn' : 'info';
  const several = new Set(tokens.map((t) => t.project)).size > 1;
  const trackTokens = [...tokens.filter((t) => t.state !== 'done'), ...[...events.shipped.values()].filter((s) => !tokens.some((t) => t.id === s.id && t.state !== 'done'))];
  // The tokens at a stage: for done, the ones that shipped; for the others, the ones still on their way.
  const at = (key: StageKey) => tokens.filter((t) => t.stage === key && (key === 'done' ? t.state === 'done' : t.state !== 'done'));
  const chosen = STAGES.find((s) => s.key === stage);
  const listed = chosen ? at(chosen.key) : [];
  const projects = [...new Set(listed.map((t) => t.project))].sort((a, b) => a.localeCompare(b));

  return (
    <section
      ref={root}
      id="line"
      className={cx('line', `tone-${tone}`, open && 'is-open', teaching && 'is-teaching', paused && 'is-paused', stale && 'is-stale')}
      aria-label="The line: how many tasks are at each stage. Select a stage to list its tasks."
    >
      {open ? <span className="line-glow" aria-hidden="true" /> : null}
      <div className="line-body">
        <span className="line-belt" aria-hidden="true">
          <i />
        </span>
        <ol className="line-row">
          {STAGES.map((s) => {
            const c = counts.find((x) => x.key === s.key)!;
            const cap = events.captions[s.key];
            const here = at(s.key);
            return (
              <li key={s.key} data-stage={s.key} className={cx('line-st', c.tone === 'danger' && 'is-bad', c.tone === 'accent' && 'is-wait', c.tone === 'info' && 'is-busy')}>
                <button type="button" className="line-btn" aria-expanded={stage === s.key} aria-controls="line-list" onClick={() => onStage(stage === s.key ? '' : s.key)}>
                  <span className="ib-node">
                    {/* Open, the last stage's node carries today's count, as a token would. */}
                    {open && s.key === 'done' && shipped ? (
                      <b className="ib-count" aria-hidden="true">{shipped.count}{shipped.capped ? '+' : ''}</b>
                    ) : (
                      <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                        {ICON[s.key]}
                      </svg>
                    )}
                    {s.key === 'merge' && events.opening > 0 ? <span key={events.opening} className="line-flash tone-ok" aria-hidden="true" /> : null}
                    {s.key === 'done' && events.burst > 0 ? (
                      <span key={events.burst} className="line-burst" aria-hidden="true">
                        {Array.from({ length: 8 }, (_, i) => (
                          <i key={i} style={{ '--i': i } as CSSProperties} />
                        ))}
                      </span>
                    ) : null}
                  </span>
                  <span className="line-name">{s.name}</span>
                  <strong className={cx('line-n', events.bumps[s.key] !== undefined && 'is-bump')} key={events.bumps[s.key] ?? 0}>
                    {s.key === 'done' ? (shipped ? `${shipped.count}${shipped.capped ? '+' : ''}` : '—') : c.count}
                  </strong>
                  <span className="sr-only"> {c.count === 1 ? 'task' : 'tasks'}</span>
                  {c.stopped > 0 ? (
                    <span className="line-stop tone-danger">
                      <Shape tone="danger" />
                      {c.stopped} stopped
                    </span>
                  ) : c.waiting > 0 ? (
                    <span className="line-stop tone-warn">
                      <Shape tone="warn" />
                      {c.waiting} for you
                    </span>
                  ) : null}
                  {/* What a stage says belongs to the open track; closed, the strip is counts only. */}
                  {!open ? null : cap ? (
                    <span key={cap.n} className={cx('line-cap', 'is-say', `tone-${cap.tone}`)}>
                      {cap.text}
                    </span>
                  ) : c.hold ? (
                    <span className={cx('line-cap', 'is-hold', `tone-${c.hold.tone}`)}>{c.hold.text}</span>
                  ) : (
                    <span className="line-cap" />
                  )}
                  <span className="line-what">{s.what}</span>
                </button>
                {open && here.length > 0 ? (
                  <ul className="line-st-tasks">
                    {here.map((t) => (
                      <li key={t.id} className="fx-enter">
                        <TaskRow t={t} several={several} live={t.state === 'moving' && (t.stage === 'run' || t.stage === 'ci')} />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ol>
        {open ? <LineTrack id="line-track" tokens={trackTokens} moving={events.moving} onMore={(key) => onStage(key)} /> : null}
      </div>
      {chosen ? (
        <div id="line-list" className="line-list fx-enter" role="region" aria-label={`${chosen.name}: tasks`}>
          <div className="line-list-bar">
            <p className="line-list-head">{listed.length > 0 ? `${chosen.name}: ${listed.length} ${plural(listed.length)}` : `${chosen.name}: nothing here right now.`}</p>
            <span className="line-list-acts">
              <button type="button" className="link-button small" aria-expanded={open} aria-controls="line-track" onClick={() => onOpen(!open)}>
                {open ? 'Hide the track' : 'Show the track'}
              </button>
              <button type="button" className="link-button small" onClick={() => onStage('')}>
                Close
              </button>
            </span>
          </div>
          {projects.map((project) => (
            <div key={project}>
              {several ? <h3 className="line-list-project">{project}</h3> : null}
              {listed
                .filter((t) => t.project === project)
                .map((t) => (
                  <TaskRow key={t.id} t={t} several={several} live={t.state === 'moving' && (t.stage === 'run' || t.stage === 'ci')} />
                ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
