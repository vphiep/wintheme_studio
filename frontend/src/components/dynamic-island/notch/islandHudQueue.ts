import type { IslandHudEvent, IslandStatusEvent } from '../../../types/liquidGlass.ts';

const LEVEL_VISIBLE_MS = 1600;
const STATUS_VISIBLE_MS = 3000;
/** The greeting carries a little more to read (greeting + date). */
const GREETING_VISIBLE_MS = 3600;
const MAX_QUEUED = 3;

export function hudVisibleMs(hud: IslandHudEvent): number {
  if (hud.kind !== 'status') return LEVEL_VISIBLE_MS;
  if (hud.event === 'startup' || hud.event === 'wake' || isBatteryWarning(hud)) return GREETING_VISIBLE_MS;
  return STATUS_VISIBLE_MS;
}

/** Same device / network toggling: keep only its latest state in the queue. */
function statusGroup(e?: IslandStatusEvent): 'bt' | 'power' | 'greeting' | 'privacy' | 'net' {
  if (e?.startsWith('bluetooth_')) return 'bt';
  if (e === 'charging' || e === 'unplugged' || e === 'battery_low' || e === 'battery_critical')
    return 'power';
  if (e === 'startup' || e === 'wake') return 'greeting';
  if (e === 'mic_in_use' || e === 'camera_in_use') return 'privacy';
  return 'net';
}

function sameSubject(a: IslandHudEvent, b: IslandHudEvent): boolean {
  const group = statusGroup(a.event);
  if (group !== statusGroup(b.event)) return false;
  // Per device / app; everything else keeps only its latest state.
  if (group === 'bt' || group === 'privacy') return a.label === b.label;
  // A battery warning must not be dropped by a later charger toast in the same burst.
  if (group === 'power') return isBatteryWarning(a) === isBatteryWarning(b);
  return true;
}

function isBatteryWarning(h: IslandHudEvent): boolean {
  return h.event === 'battery_low' || h.event === 'battery_critical';
}

/** Glow / shake cue drawn on the island edge for a status toast, if any. */
export type IslandEdgeCue = 'charging' | 'low_battery';

export function edgeCueFor(hud: IslandHudEvent | null | undefined): IslandEdgeCue | null {
  if (!hud || hud.kind !== 'status') return null;
  if (hud.event === 'charging') return 'charging';
  if (isBatteryWarning(hud)) return 'low_battery';
  return null;
}

/** Adds a status toast to the pending queue: replaces a stale one for the same subject, caps length. */
export function enqueueStatusToast(queue: IslandHudEvent[], next: IslandHudEvent): IslandHudEvent[] {
  const kept = queue.filter((q) => !sameSubject(q, next));
  kept.push(next);
  return kept.slice(-MAX_QUEUED);
}

export type GreetingPart = 'morning' | 'afternoon' | 'evening' | 'night';

export function greetingForHour(hour: number): GreetingPart {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 22) return 'evening';
  return 'night';
}
