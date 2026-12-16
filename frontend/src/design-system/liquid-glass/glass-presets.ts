import type { GlassMaterialVariant } from '../../types/liquidGlass';
import type { GlassMaterialFamily } from './LiquidGlassMaterialModel';

export type GlassSurfaceRole =
  | 'dynamic-island'
  | 'status-bar'
  | 'floating-pill'
  | 'hud-toast'
  | 'quick-menu'
  | 'control-center'
  | 'notification-center'
  | 'widget'
  | 'launcher'
  | 'popover'
  | 'context-menu'
  | 'dock'
  | 'panel'
  | 'themed-surface';

export interface GlassRolePreset {
  role: GlassSurfaceRole;
  /** Canonical foundational family for this surface role. */
  family: GlassMaterialFamily;
  /** Backward-compatible variant alias aligned with `family`. */
  variant: GlassMaterialVariant;
  radiusPx: number;
  elevated: boolean;
  shadowIntensity: number;
  specularStrength: number;
}

export const GLASS_ROLE_PRESETS: Record<GlassSurfaceRole, GlassRolePreset> = {
  'dynamic-island': {
    role: 'dynamic-island',
    family: 'clear',
    variant: 'clear',
    radiusPx: 32,
    elevated: true,
    shadowIntensity: 0,
    specularStrength: 1.0,
  },
  'status-bar': {
    role: 'status-bar',
    family: 'clear',
    variant: 'clear',
    radiusPx: 9999,
    elevated: false,
    shadowIntensity: 0,
    specularStrength: 0.78,
  },
  'floating-pill': {
    role: 'floating-pill',
    family: 'clear',
    variant: 'clear',
    radiusPx: 999,
    elevated: false,
    shadowIntensity: 0,
    specularStrength: 0.85,
  },
  'hud-toast': {
    role: 'hud-toast',
    family: 'regular',
    variant: 'regular',
    radiusPx: 24,
    elevated: false,
    shadowIntensity: 0.16,
    specularStrength: 0.78,
  },
  'quick-menu': {
    role: 'quick-menu',
    family: 'frosted',
    variant: 'frosted',
    radiusPx: 20,
    elevated: true,
    shadowIntensity: 0.34,
    specularStrength: 0.76,
  },
  'control-center': {
    role: 'control-center',
    family: 'regular',
    variant: 'regular',
    radiusPx: 24,
    elevated: true,
    shadowIntensity: 0.36,
    specularStrength: 0.84,
  },
  'notification-center': {
    role: 'notification-center',
    family: 'regular',
    variant: 'regular',
    radiusPx: 24,
    elevated: true,
    shadowIntensity: 0.28,
    specularStrength: 0.82,
  },
  widget: {
    role: 'widget',
    family: 'regular',
    variant: 'regular',
    radiusPx: 22,
    elevated: false,
    shadowIntensity: 0.18,
    specularStrength: 0.78,
  },
  launcher: {
    role: 'launcher',
    family: 'frosted',
    variant: 'frosted',
    radiusPx: 28,
    elevated: true,
    shadowIntensity: 0.38,
    specularStrength: 0.82,
  },
  popover: {
    role: 'popover',
    family: 'regular',
    variant: 'regular',
    radiusPx: 18,
    elevated: true,
    shadowIntensity: 0.34,
    specularStrength: 0.8,
  },
  'context-menu': {
    role: 'context-menu',
    family: 'frosted',
    variant: 'frosted',
    radiusPx: 14,
    elevated: true,
    shadowIntensity: 0.34,
    specularStrength: 0.74,
  },
  dock: {
    role: 'dock',
    family: 'regular',
    variant: 'regular',
    radiusPx: 24,
    elevated: false,
    shadowIntensity: 0.22,
    specularStrength: 0.86,
  },
  panel: {
    role: 'panel',
    family: 'frosted',
    variant: 'frosted',
    radiusPx: 18,
    elevated: false,
    shadowIntensity: 0.2,
    specularStrength: 0.68,
  },
  'themed-surface': {
    role: 'themed-surface',
    family: 'tinted',
    variant: 'tinted',
    radiusPx: 24,
    elevated: true,
    shadowIntensity: 0.28,
    specularStrength: 0.84,
  },
};
