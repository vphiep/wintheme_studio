import type { GlassMaterialVariant } from '../../types/liquidGlass';

export type GlassSurfaceRole =
  | 'dynamic-island'
  | 'status-bar'
  | 'quick-menu'
  | 'control-center'
  | 'notification-center'
  | 'widget'
  | 'launcher'
  | 'popover'
  | 'context-menu'
  | 'dock'
  | 'panel';

export interface GlassRolePreset {
  role: GlassSurfaceRole;
  variant: GlassMaterialVariant;
  radiusPx: number;
  elevated: boolean;
  specularStrength: number;
}

export const GLASS_ROLE_PRESETS: Record<GlassSurfaceRole, GlassRolePreset> = {
  'dynamic-island': {
    role: 'dynamic-island',
    variant: 'regular',
    radiusPx: 32,
    elevated: true,
    specularStrength: 1.0,
  },
  'status-bar': {
    role: 'status-bar',
    variant: 'thin',
    radiusPx: 9999,
    elevated: false,
    specularStrength: 0.75,
  },
  'quick-menu': {
    role: 'quick-menu',
    variant: 'thick',
    radiusPx: 20,
    elevated: true,
    specularStrength: 0.85,
  },
  'control-center': {
    role: 'control-center',
    variant: 'thick',
    radiusPx: 26,
    elevated: true,
    specularStrength: 0.9,
  },
  'notification-center': {
    role: 'notification-center',
    variant: 'regular',
    radiusPx: 24,
    elevated: true,
    specularStrength: 0.85,
  },
  widget: {
    role: 'widget',
    variant: 'thin',
    radiusPx: 22,
    elevated: false,
    specularStrength: 0.8,
  },
  launcher: {
    role: 'launcher',
    variant: 'thick',
    radiusPx: 28,
    elevated: true,
    specularStrength: 0.9,
  },
  popover: {
    role: 'popover',
    variant: 'thick',
    radiusPx: 18,
    elevated: true,
    specularStrength: 0.85,
  },
  'context-menu': {
    role: 'context-menu',
    variant: 'thick',
    radiusPx: 14,
    elevated: true,
    specularStrength: 0.8,
  },
  dock: {
    role: 'dock',
    variant: 'thin',
    radiusPx: 28,
    elevated: true,
    specularStrength: 0.95,
  },
  panel: {
    role: 'panel',
    variant: 'regular',
    radiusPx: 18,
    elevated: false,
    specularStrength: 0.7,
  },
};
