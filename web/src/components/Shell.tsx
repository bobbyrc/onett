import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useCan } from '../auth';
import { useLiveStatus } from '../events';
import { useControl, useStats } from '../queries';
import { isUnder, sectionFor, SECTIONS, type NavPage } from '../lib/nav';
import { useRouteTitle } from '../lib/pageTitle';
import { describePause } from '../lib/pause';
import { usePageTransitions } from '../lib/pageTransition';
import { moodOf, useNeeds } from '../lib/useNeeds';
import { useConnection } from '../lib/connection';
import { formatDuration } from '../lib/time';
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

// One icon per section, shown above its label in the phone's tab bar.
const ICON: Record<string, ReactNode> = {
  Inbox: <path d="M3 4h14v12H3zM3 11h4l1 2h4l1-2h4" />,
  Work: <path d="M3 5l2 2 3-3M3 12l2 2 3-3M11 6h6M11 13h6" />,
  Chat: <path d="M3 4h14v9H8l-4 3v-3H3z" />,
  Operations: <path d="M2 10h4l2-5 4 10 2-5h4" />,
  Settings: (
    <>
      <path d="M3 6h7M14 6h3M3 14h3M10 14h7" />
      <circle cx="12" cy="6" r="2" />
      <circle cx="8" cy="14" r="2" />
    </>
  ),
};

/** The bar under the top bar while the live stream is down: how old what is on screen is, counting up. */
function LostBanner({ since }: { since: number }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <p className="shell-banner tone-danger" role="status">
      Connection lost. {/* The age changes every second; a screen reader hears the sentence once. */}
      <span aria-hidden="true">This is what onett knew {formatDuration(Math.max(tick - since, 0))} ago. </span>
      Reconnecting.
    </p>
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
  usePageTransitions();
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
  const live = useLiveStatus() === 'live';
  const connection = useConnection(live);
  const { needs } = useNeeds();
  // The mood of the line colours the brand's lit segment and the line's moving dashes: grey while
  // paused or offline, red while something is stopped, amber while something waits, else blue.
  // It reads the same list of needs as the Inbox's headline, so the two cannot disagree.
  const mood = !live || control.data?.paused ? 'idle' : moodOf(needs);

  return (
    <div className="app" data-mood={mood}>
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
              <svg className="nav-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                {ICON[section.label]}
              </svg>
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
      {connection.lost && !live ? (
        <LostBanner since={connection.since} />
      ) : connection.back ? (
        <p className="shell-banner tone-ok" role="status">
          Reconnected. Catching up on what you missed.
        </p>
      ) : null}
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
