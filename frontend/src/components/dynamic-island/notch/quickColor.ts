export const DEFAULT_QUICK_ACTIVE_COLOR = '#C4B5FD';

export interface QuickColorPreset {
  id: string;
  labelKey: string;
  hex: string;
}

export const QUICK_ACTIVE_COLOR_PRESETS: QuickColorPreset[] = [
  { id: 'lavender', labelKey: 'lavender', hex: '#C4B5FD' },
  { id: 'sky', labelKey: 'sky', hex: '#38BDF8' },
  { id: 'blue', labelKey: 'blue', hex: '#60A5FA' },
  { id: 'emerald', labelKey: 'emerald', hex: '#34D399' },
  { id: 'rose', labelKey: 'rose', hex: '#F472B6' },
  { id: 'amber', labelKey: 'amber', hex: '#FBBF24' },
  { id: 'coral', labelKey: 'coral', hex: '#FB7185' },
  { id: 'white', labelKey: 'white', hex: '#F8FAFC' },
];

const HEX6_RE = /^#[0-9A-Fa-f]{6}$/;

/** Normalizes a 6-digit hex color string, falling back to DEFAULT_QUICK_ACTIVE_COLOR. */
export function normalizeQuickActiveColor(
  value?: string | null,
  fallback = DEFAULT_QUICK_ACTIVE_COLOR
): string {
  const trimmed = value?.trim() ?? '';
  if (HEX6_RE.test(trimmed)) return trimmed.toUpperCase();
  if (/^[0-9A-Fa-f]{6}$/.test(trimmed)) return `#${trimmed.toUpperCase()}`;
  return fallback;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = normalizeQuickActiveColor(hex).slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

/** Converts a hex color to an `rgba(r, g, b, alpha)` CSS string. */
export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped})`;
}

/** Returns true when dark text (#090D16) provides better contrast than white text. */
export function isLightHexColor(hex: string): boolean {
  const [r, g, b] = parseHexRgb(hex);
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma >= 150;
}

export interface QuickActiveTone {
  hex: string;
  isLight: boolean;
  textColor: string;
  dividerColor: string;
  softBg: string;
  softBorder: string;
  focusBorder: string;
}

/** Derives accessible active tile, badge, slider, and subview colors from a user-chosen hex color. */
export function getQuickActiveTone(value?: string | null): QuickActiveTone {
  const hex = normalizeQuickActiveColor(value);
  const isLight = isLightHexColor(hex);
  return {
    hex,
    isLight,
    textColor: isLight ? '#090D16' : '#FFFFFF',
    dividerColor: isLight ? 'rgba(15, 23, 42, 0.20)' : 'rgba(255, 255, 255, 0.24)',
    softBg: hexWithAlpha(hex, 0.14),
    softBorder: hexWithAlpha(hex, 0.38),
    focusBorder: hexWithAlpha(hex, 0.65),
  };
}
