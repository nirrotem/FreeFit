import { useEffect, useMemo, useState } from 'react';

/**
 * Tiny change-notification bus. Repositories call `notify()` after every write and
 * screens re-run their queries via `useLiveQuery`. Good enough for a single-user app.
 */
const listeners = new Set<() => void>();

export function notify() {
  listeners.forEach((l) => l());
}

/** Hear about every write, for code that isn't a screen. */
export function onWrite(listener: () => void) {
  listeners.add(listener);
}

export function useLiveQuery<T>(query: () => T, deps: unknown[] = []): T {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion((v) => v + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(query, [version, ...deps]);
}
