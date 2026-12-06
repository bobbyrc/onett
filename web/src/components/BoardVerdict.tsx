import { Fragment, type MouseEvent } from 'react';
import type { Verdict } from '../lib/verdict';
import { LineWindow } from './AndonBoard';

// Scroll to a need's row and put focus on its title link, so a keyboard or screen-reader user lands
// there too. A link whose row is not on the page does nothing.
function jump(event: MouseEvent, target: string) {
  const row = document.getElementById(target);
  if (!row) return;
  event.preventDefault();
  row.scrollIntoView({ block: 'center' });
  row.querySelector<HTMLElement>('.ov-need-title a')?.focus({ preventScroll: true });
}

/** The sentence on the board: what to do first, with the line window beside it. */
export function BoardVerdict({ verdict, availableNeedKeys }: { verdict: Verdict; availableNeedKeys?: Set<string> }) {
  const { tail } = verdict;
  const first = verdict.first && (!availableNeedKeys || availableNeedKeys.has(verdict.first.target.replace(/^need-/, '')))
    ? verdict.first
    : undefined;
  const then = verdict.then.filter((link) => !availableNeedKeys || availableNeedKeys.has(link.target.replace(/^need-/, '')));
  const more = verdict.more + verdict.then.length - then.length;
  return (
    <section className="ov-verdict" aria-label="What to do first">
      <div className="ov-verdict-main">
        <h2 className="ov-verdict-head">
          <span className={`lamp lamp-${verdict.lamp}`} aria-hidden="true" />
          {verdict.head}
        </h2>
        <p className="ov-verdict-text">
          {verdict.lead ? <b>{verdict.lead}</b> : null}
          {verdict.lead && verdict.rest ? ' ' : null}
          {verdict.rest}
          {first ? (
            <>{verdict.rest ? ' ' : null}<a className="ov-verdict-link" href={`#${first.target}`} onClick={(event) => jump(event, first.target)}>Go to first item</a></>
          ) : null}
          {then.length > 0 ? (
            <>
              {' '}Also needs attention:{' '}
              {then.map((link, index) => (
                <Fragment key={link.target}>
                  {index > 0 ? ' · ' : null}
                  <a className="ov-verdict-link" href={`#${link.target}`} onClick={(event) => jump(event, link.target)}>
                    {link.label}
                  </a>
                </Fragment>
              ))}
              {more > 0 ? ` … and ${more} more.` : '.'}
            </>
          ) : null}
          {tail ? ` ${tail}` : null}
        </p>
      </div>
      <LineWindow />
    </section>
  );
}
