// A page change plays as a short slide: the old page leaves, the new one arrives, and a task's
// title grows out of the row that was clicked. It uses the browser's View Transitions API where
// it exists and does nothing otherwise, or when the system asks for reduced motion. Navigation
// is never held back: the route changes in the transition's first frame, and the animation runs
// on snapshots after it.
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';

type Starter = (update: () => void) => unknown;

/** The in-app path a plain click on this link would go to, or null when the browser or the link's own handler should take it. */
export function transitionTarget(event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'target'>, here: Location): string | null {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const a = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return null;
  if (a.origin !== here.origin || a.pathname.startsWith('/api/')) return null;
  // The same page with other filters or another anchor is not a page change.
  if (a.pathname === here.pathname) return null;
  return a.pathname + a.search + a.hash;
}

export function usePageTransitions() {
  const navigate = useNavigate();
  useEffect(() => {
    const start = (document as Document & { startViewTransition?: Starter }).startViewTransition?.bind(document);
    if (!start || typeof window.matchMedia !== 'function') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onClick = (event: MouseEvent) => {
      if (reduced.matches) return;
      const to = transitionTarget(event, window.location);
      if (to === null) return;
      // The router's own handler sees the click as handled and leaves the navigation to us.
      event.preventDefault();
      // A link to a task lends its words the title's name, so the title grows from them. One
      // element may hold the name at a time, so not from a page that already has a task title.
      const link = (event.target as Element).closest<HTMLElement>('a[href]');
      const hero = to.startsWith('/tasks/') && link && !document.querySelector('.task-head h1') ? link : null;
      if (hero) hero.style.setProperty('view-transition-name', 'task-hero');
      start(() => {
        if (hero) hero.style.removeProperty('view-transition-name');
        flushSync(() => void navigate(to));
      });
    };
    // Capture: before the router's handler on the link.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [navigate]);
}
