import { Fragment, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useCan } from '../auth';
import { useControl, useStats } from '../queries';
import { isUnder, sectionFor, SECTIONS, type NavPage } from '../lib/nav';
import { useRouteTitle } from '../lib/pageTitle';
import { describePause } from '../lib/pause';
import { cx } from '../lib/format';
import { AccountPanel } from './AccountPanel';
import { BrandMark } from './BrandMark';
import { LiveIndicator } from './LiveIndicator';
import { PauseSwitch } from './PauseSwitch';

/** A count on a link: amber for what waits on you, red for what stopped. */
function CountBadge({ count, label, stop = false }: { count: number; label: string; stop?: boolean }) {
  return (
    <span className={cx('count-badge', stop && 'stop')}>
      {count}
      <span className="sr-only"> {label}</span>
    </span>
  );
}

/**
 * The frame around every page: a top bar with the five sections (a tab bar along the bottom
 * under 760px), a row of links for the pages of the section you are in, and the page. The
 * sections and their pages are in lib/nav.ts.
 */
export function Shell({ children }: { children: ReactNode }) {
  const mainRef = useRef<HTMLElement>(null);
  useRouteTitle();
  const { pathname } = useLocation();
  const stats = useStats();
  const control = useControl();
  const administer = useCan('administer');
  const counts = {
    approvals: stats.data?.approvals_pending ?? 0,
    blocked: stats.data?.tasks_by_status.blocked ?? 0,
  };
  const badge = (page: NavPage) => {
    const count = page.count ? counts[page.count] : 0;
    if (!page.count || count === 0) return null;
    return <CountBadge count={count} label={page.count === 'approvals' ? 'awaiting approval' : 'blocked'} stop={page.count === 'blocked'} />;
  };
  const visible = (page: NavPage) => !page.admin || administer;
  const current = sectionFor(pathname);
  const pages = current.pages.filter(visible);
  const pause = control.data?.paused ? control.data.pause : undefined;

  return (
    <div className="app">
      {/* The first Tab stop: past the navigation, straight to the page. */}
      <a
        className="btn btn-primary skip-link"
        href="#main"
        onClick={(event) => {
          // Move focus without leaving "#main" in the address bar.
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="top">
        <Link to="/" className="brand" aria-label="onett, home">
          <BrandMark />
          onett
        </Link>
        <nav aria-label="Main" className="nav">
          {SECTIONS.map((section) => (
            // A section's link goes to its first page, and is lit on every page it holds.
            <Link
              key={section.label}
              to={section.pages[0].to}
              className={cx('nav-item', section === current && 'active')}
              aria-current={section === current ? (pathname === section.pages[0].to ? 'page' : 'true') : undefined}
            >
              <span>{section.label}</span>
              {section.pages.filter(visible).map((page) => (
                <Fragment key={page.to}>{badge(page)}</Fragment>
              ))}
            </Link>
          ))}
        </nav>
        <div className="top-right">
          <LiveIndicator />
          <PauseSwitch />
          <AccountPanel>
            {/* Under 1040px the top bar has no room for the pause switch, so it is in this menu. */}
            <div className="menu-pause">
              <PauseSwitch />
            </div>
          </AccountPanel>
        </div>
      </header>
      {control.data?.paused ? (
        <p className="shell-strip" role="status">
          <span className="lamp" aria-hidden="true" />
          <span className="shell-strip-text">{pause ? describePause(pause) : 'Paused.'} No new runs start.</span>
        </p>
      ) : null}
      {pages.length > 1 ? (
        <nav aria-label={`${current.label} pages`} className="subnav">
          {pages.map((page) => (
            <Link
              key={page.to}
              to={page.to}
              className={cx('subnav-item', isUnder(pathname, page.to) && 'active')}
              aria-current={pathname === page.to ? 'page' : isUnder(pathname, page.to) ? 'true' : undefined}
            >
              {page.label}
              {badge(page)}
            </Link>
          ))}
        </nav>
      ) : null}
      <main ref={mainRef} id="main" tabIndex={-1} className="main">
        {children}
      </main>
    </div>
  );
}
