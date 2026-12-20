// The opened track: each task a token under its stage, which slides to the next one when its stage
// changes. Tokens are placed by transform only (see LineStrip.css), so no element is measured.
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { cx } from '../lib/format';
import { layoutTrack, type LineToken, type StageKey } from '../lib/line';
import { Shape } from './Shape';

type Vars = CSSProperties & Record<`--${string}`, number | string>;

export function LineTrack({ id, tokens, moving, onMore }: { id: string; tokens: LineToken[]; moving: ReadonlySet<string>; onMore: (stage: StageKey) => void }) {
  // A stable order in the DOM, so React never moves a node: a moved node loses its transition.
  const sorted = [...tokens].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const layout = layoutTrack(sorted);
  return (
    <div id={id} className="track" style={{ '--track-h': layout.height } as Vars} role="group" aria-label="The track: each task at its stage">
      {layout.placed.map(({ token: t, col, y, hidden }) => (
        <Link
          key={t.id}
          to={`/tasks/${t.id}`}
          title={`${t.title} · ${t.project} · ${t.words}`}
          className={cx('tk', `tone-${t.tone}`, `state-${t.state}`, `stage-${t.stage}`, moving.has(t.id) && 'is-moving', hidden && 'is-hidden')}
          style={{ '--col': col, '--y': y } as Vars}
          tabIndex={hidden ? -1 : undefined}
          aria-hidden={hidden || undefined}
        >
          <span className="tk-in">
            <Shape tone={t.tone} spin={t.state === 'moving' && (t.stage === 'run' || t.stage === 'ci')} />
            <span className="tk-title">{t.title}</span>
            <span className="tk-meta">
              {t.project} · {t.words}
            </span>
          </span>
        </Link>
      ))}
      {layout.more.map((m) => (
        <button key={m.stage} type="button" className="tk tk-more" style={{ '--col': m.col, '--y': m.y } as Vars} onClick={() => onMore(m.stage)}>
          <span className="tk-in">+{m.count} more</span>
        </button>
      ))}
      {tokens.length === 0 ? <p className="track-empty">Nothing is on the line right now.</p> : null}
    </div>
  );
}
