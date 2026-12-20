// The headline of the Inbox: one sentence with its mark, then the line's state and the day's facts.
import { cx } from '../lib/format';
import type { Headline } from '../lib/headline';
import { Shape } from './Shape';
import './InboxHero.css';

export function InboxHero({ headline }: { headline: Headline }) {
  return (
    <header className="hero">
      <h1 className={cx('hero-h', `tone-${headline.tone}`)}>
        <Shape tone={headline.tone} className="hero-mark" />
        <span className="sr-only">Inbox: </span>
        {/* The key remounts the words, so the pop plays again when they change. */}
        <span key={headline.text} className="hero-text">{headline.text}</span>
      </h1>
      <p className="hero-sub">
        <span className={cx('hero-line', `tone-${headline.line.tone}`)}>
          <Shape tone={headline.line.tone} live={headline.line.state === 'running'} />
          <span className="hero-line-words">{headline.line.label}</span>
        </span>
        {headline.facts.map((fact) => (
          <span key={fact} className="hero-fact">{fact}</span>
        ))}
      </p>
      {headline.sub ? <p className="hero-note">{headline.sub}</p> : null}
    </header>
  );
}
