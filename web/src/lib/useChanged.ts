// Marks the rows of a list that changed, or appeared, since the last data, for a short moment.
import { useEffect, useRef, useState } from 'react';

/** How long a change stays marked: the design's --d-say. */
export const SAY_MS = 2400;

interface Memory {
  scope: string;
  seen: Map<string, string>;
}

interface Marks {
  changed: ReadonlySet<string>;
  entered: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

export function useChanged<T>(
  rows: readonly T[] | undefined,
  key: (row: T) => string,
  signature: (row: T) => string,
  scope = '',
): Marks {
  const memory = useRef<Memory | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The callers pass new functions each render; reading them through refs keeps them out of the
  // effect's dependencies, so a re-render alone never re-runs the comparison.
  const keyOf = useRef(key);
  const sigOf = useRef(signature);
  const [marks, setMarks] = useState<Marks>({ changed: NONE, entered: NONE });

  useEffect(() => {
    keyOf.current = key;
    sigOf.current = signature;
  });

  useEffect(() => {
    if (rows === undefined) return;
    const seen = new Map<string, string>();
    for (const row of rows) seen.set(keyOf.current(row), sigOf.current(row));
    const before = memory.current;
    memory.current = { scope, seen };
    // The first data, or data for another filter, is not a change.
    if (!before || before.scope !== scope) return;

    const changed = new Set<string>();
    const entered = new Set<string>();
    for (const [k, sig] of seen) {
      if (!before.seen.has(k)) entered.add(k);
      else if (before.seen.get(k) !== sig) changed.add(k);
    }
    if (changed.size === 0 && entered.size === 0) return;

    setMarks({ changed, entered });
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setMarks({ changed: NONE, entered: NONE });
    }, SAY_MS);
  }, [rows, scope]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return marks;
}
