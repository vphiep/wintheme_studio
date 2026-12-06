import { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauriClient';
import type { SystemTelemetry } from '../../types/liquidGlass';

const TELEMETRY_POLL_MS = 3000;

/** Fresh CPU / RAM / battery while mounted; pauses when the window is hidden. */
export function useLiveTelemetry(initial: SystemTelemetry, pollMs = TELEMETRY_POLL_MS): SystemTelemetry {
  const [telemetry, setTelemetry] = useState(initial);
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    const poll = () => {
      timer = null;
      if (document.hidden) return;
      tauriClient
        .getLiveTelemetry()
        .then((next) => {
          if (!cancelled) setTelemetry(next);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled && !document.hidden) timer = window.setTimeout(poll, pollMs);
        });
    };
    const onVisibility = () => {
      if (!document.hidden && timer === null) poll();
    };
    poll();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [pollMs]);
  return telemetry;
}
