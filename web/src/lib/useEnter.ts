import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Whether a list has painted once with its history in. Rows read it when they mount: a row that mounts with the list
 * stays still, a row that arrives later animates in (so opening a thread does not animate its
 * whole history, but a new message does).
 */
export const ArmedContext = createContext<RefObject<boolean> | null>(null);

/**
 * The ref a list gives to ArmedContext: false until the list has painted once with `ready` true,
 * true from then on. A list that fills in from a second request passes `ready` false until it has.
 */
export function useArmed(ready = true): RefObject<boolean> {
  const armed = useRef(false);
  useEffect(() => {
    if (ready) armed.current = true;
  });
  return armed;
}

/** True for a component that mounted after its list first painted. Fixed at mount. */
export function useArrivedLate(): boolean {
  const armed = useContext(ArmedContext);
  const [late] = useState(() => armed?.current === true);
  return late;
}
