export type FullscreenVisualizerMode =
  | 'edge_plasma'
  | 'edge_spectrum'
  | 'edge_particles'
  | 'stage_vortex'
  | 'studio_sync';

export const FULLSCREEN_VISUALIZER_MODES: FullscreenVisualizerMode[] = [
  'edge_plasma',
  'edge_spectrum',
  'edge_particles',
  'stage_vortex',
  'studio_sync',
];

export const FULLSCREEN_VIZ_KEY = 'wintheme.fullscreenPlayer.vizMode.v1';

export function isFullscreenVisualizerMode(value: unknown): value is FullscreenVisualizerMode {
  return FULLSCREEN_VISUALIZER_MODES.includes(value as FullscreenVisualizerMode);
}

export function readFullscreenVizMode(): FullscreenVisualizerMode {
  try {
    const saved = window.localStorage.getItem(FULLSCREEN_VIZ_KEY);
    if (isFullscreenVisualizerMode(saved)) return saved;
  } catch {
    // ignore storage failures
  }
  return 'edge_plasma';
}
