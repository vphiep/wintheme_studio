export type FullscreenVisualizerMode = 'silk' | 'nebula' | 'hole' | 'horizon' | 'warp' | 'aura' | 'studio_sync';

/**
 * - `silk`: ribbons of light threads that twist across the screen behind the player;
 * - `nebula`: a planet of particles with a galaxy disk, centred on the album cover;
 * - `hole`: a black hole with its glowing disc, the album cover floating in the shadow;
 * - `horizon`: mountains made of the last seconds of sound, under an aurora;
 * - `warp`: a tunnel of sound rings and star streaks opening behind the cover;
 * - `aura`: a soft band of light flowing around the four screen edges;
 * - `studio_sync`: the island's own Lighting Studio visualizer.
 */
export const FULLSCREEN_VISUALIZER_MODES: FullscreenVisualizerMode[] = [
  'silk',
  'nebula',
  'hole',
  'horizon',
  'warp',
  'aura',
  'studio_sync',
];

/**
 * How far the backdrop is lowered behind a scene (0..1), over the fluid and over the other
 * backdrops: the scenes are light on dark. The hole brings its own sky and needs black space.
 */
export function backdropDim(mode: FullscreenVisualizerMode, fluid: boolean): number {
  if (mode === 'studio_sync') return 0;
  if (mode === 'hole') return 0.93;
  return fluid ? 0.16 : 0.5;
}

export const FULLSCREEN_VIZ_KEY = 'wintheme.fullscreenPlayer.vizMode.v1';

/** Modes of the first version → what replaced them, so a saved choice carries over. */
const RENAMED: Record<string, FullscreenVisualizerMode> = {
  edge_plasma: 'aura',
  edge_spectrum: 'horizon',
  edge_particles: 'nebula',
  stage_vortex: 'warp',
};

export function isFullscreenVisualizerMode(value: unknown): value is FullscreenVisualizerMode {
  return FULLSCREEN_VISUALIZER_MODES.includes(value as FullscreenVisualizerMode);
}

export function parseFullscreenVizMode(saved: string | null): FullscreenVisualizerMode {
  if (isFullscreenVisualizerMode(saved)) return saved;
  return (saved && Object.hasOwn(RENAMED, saved) && RENAMED[saved]) || 'silk';
}

export function readFullscreenVizMode(): FullscreenVisualizerMode {
  try {
    return parseFullscreenVizMode(window.localStorage.getItem(FULLSCREEN_VIZ_KEY));
  } catch {
    // Storage unavailable.
    return 'silk';
  }
}
