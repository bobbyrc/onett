// The headline of the Inbox: one sentence with its mark, then the day's facts.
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
      {/* The line's own state (running, paused, offline) is in the top bar, on every page. */}
      {headline.facts.length > 0 ? <p className="hero-sub">{headline.facts.join(' · ')}</p> : null}
      {headline.sub ? <p className="hero-sub hero-note">{headline.sub}</p> : null}
    </header>
  );
}
