import { useEffect, useRef, useState } from 'react';

/**
 * `value`, or for `holdMs` after it went missing the last one there was. Between two songs Windows
 * reports no title, no cover or no session for a moment; showing that would tear the player down
 * and build it up again.
 */
export function useHeld<T>(value: T | null | undefined, holdMs: number): T | null {
  const last = useRef<T | null>(null);
  const [, expired] = useState(0);
  const missing = value === null || value === undefined;
  if (!missing) last.current = value;
  useEffect(() => {
    if (!missing || last.current === null) return;
    const id = window.setTimeout(() => {
      last.current = null;
      expired((n) => n + 1);
    }, holdMs);
    return () => window.clearTimeout(id);
  }, [missing, holdMs]);
  return last.current;
}
