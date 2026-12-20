// Whether the live stream is lost, for the banner under the top bar and for pages that grey out
// what they can no longer vouch for.
import { useEffect, useState } from 'react';

/** The live stream has to be down this long before the app says the connection is lost. */
export const LOST_MS = 5000;
/** How long "Reconnected" stays. */
export const SAY_MS = 2400;

/**
 * Whether the live stream is lost (down for more than LOST_MS, counted from mount when it never
 * connected), since when, or came back just now. The state is only set from timer callbacks,
 * never in the effect body.
 */
export function useConnection(live: boolean) {
  const [s, setS] = useState({ lost: false, back: false, since: 0 });
  useEffect(() => {
    if (live) {
      const settle = setTimeout(() => setS((p) => (p.lost ? { lost: false, back: true, since: 0 } : p)), 0);
      const quiet = setTimeout(() => setS((p) => (p.back ? { ...p, back: false } : p)), SAY_MS);
      return () => {
        clearTimeout(settle);
        clearTimeout(quiet);
      };
    }
    const dropped = Date.now();
    const down = setTimeout(() => setS({ lost: true, back: false, since: dropped }), LOST_MS);
    return () => clearTimeout(down);
  }, [live]);
  return s;
}
