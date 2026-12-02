export type SpringPresetName = 'gentle' | 'smooth' | 'snappy' | 'bouncy' | 'heavy' | 'custom';

export interface SpringPhysicsConfig {
  type: 'spring';
  stiffness: number;
  damping: number;
  mass: number;
}

export const SPRING_PRESETS: Record<Exclude<SpringPresetName, 'custom'>, SpringPhysicsConfig> = {
  gentle: { type: 'spring', stiffness: 120, damping: 20, mass: 1.0 },
  smooth: { type: 'spring', stiffness: 200, damping: 24, mass: 0.95 },
  snappy: { type: 'spring', stiffness: 350, damping: 28, mass: 0.85 },
  bouncy: { type: 'spring', stiffness: 300, damping: 15, mass: 0.9 },
  heavy: { type: 'spring', stiffness: 180, damping: 30, mass: 1.25 },
};

export const SPRING_PRESET_META: Array<{
  id: Exclude<SpringPresetName, 'custom'>;
  label: string;
  description: string;
}> = [
  { id: 'gentle', label: 'Gentle', description: 'Soft ambient motion for background panels & fades.' },
  { id: 'smooth', label: 'Smooth', description: 'Balanced Apple-like fluid desktop transitions.' },
  { id: 'snappy', label: 'Snappy', description: 'Crisp responsive feedback for buttons, menus & toggles.' },
  { id: 'bouncy', label: 'Bouncy', description: 'Playful elastic settle for Dynamic Island & dock.' },
  { id: 'heavy', label: 'Heavy', description: 'Grounded high-inertia feel for large windows & sheets.' },
];

export function resolveSpring(
  preset: SpringPresetName,
  custom?: { stiffness: number; damping: number; mass: number }
): SpringPhysicsConfig {
  if (preset === 'custom' && custom) {
    return { type: 'spring', ...custom };
  }
  return SPRING_PRESETS[preset === 'custom' ? 'smooth' : preset];
}
