// Rows that stay slide to their new place when a row above them leaves or arrives (the FLIP
// technique: measure where each row was, let the layout change, animate from the old place).
import { useLayoutEffect, useRef, type RefObject } from 'react';

// "320ms" or "0.32s" to milliseconds; anything else is the fallback.
function ms(value: string, fallback: number): number {
  const n = parseFloat(value);
  if (Number.isNaN(n)) return fallback;
  return value.trim().endsWith('ms') ? n : value.trim().endsWith('s') ? n * 1000 : fallback;
}

/** Put the returned ref on the list. Each child with a `data-flip` attribute slides when `deps` change and it moved. */
export function useFlip<T extends HTMLElement>(deps: readonly unknown[]): RefObject<T | null> {
  const ref = useRef<T>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const base = root.getBoundingClientRect().top;
    const next = new Map<string, number>();
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const style = getComputedStyle(document.documentElement);
    const duration = ms(style.getPropertyValue('--d-enter'), 320);
    const easing = style.getPropertyValue('--e-out').trim() || 'cubic-bezier(0.2, 0.8, 0.2, 1)';
    for (const el of Array.from(root.children)) {
      if (!(el instanceof HTMLElement) || !el.dataset.flip) continue;
      // Measured from the list, so scrolling the page does not look like a move.
      const top = el.getBoundingClientRect().top - base;
      next.set(el.dataset.flip, top);
      const before = tops.current.get(el.dataset.flip);
      if (before !== undefined && Math.abs(before - top) > 1 && !reduced && typeof el.animate === 'function') {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration, easing });
      }
    }
    tops.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what makes the rows move
  }, deps);
  return ref;
}
