import { AnimatePresence, motion } from 'framer-motion';
import { Sun, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useI18n } from '../../../localization';
import type { IslandThemeId } from '../../../types/liquidGlass';
import { resolveAccessoryThemeOverrides } from '../islandThemes';
import type { ActiveIslandHud } from './useIslandHud';

interface IslandSystemHudProps {
  hud: ActiveIslandHud | null;
  radius: number;
  accentHex: string;
  themeId?: IslandThemeId;
}

/**
 * MediaMate / NotchNook-style volume & brightness HUD drawn over the island itself, so the
 * island replaces the Windows OSD. Distinguishes Volume (accent wave bar) vs Brightness
 * (warm golden sunbeam glow) and adapts to the active whole-island theme.
 */
export function IslandSystemHud({ hud, radius, accentHex, themeId }: IslandSystemHudProps) {
  const { t } = useI18n();
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
  const isLight = themeOverride.toneOverride === 'light';
  const isBrightness = hud?.kind === 'brightness';

  return (
    <AnimatePresence>
      {hud && (
        <motion.div
          key="island-system-hud"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center"
          style={{ borderRadius: radius }}
        >
          <div
            className="flex h-full max-h-[68px] w-full items-center gap-3 px-4"
            style={{
              borderRadius: radius,
              background: isBrightness
                ? isLight
                  ? 'linear-gradient(90deg, rgba(254,243,199,0.92), rgba(255,255,255,0.94))'
                  : 'linear-gradient(90deg, rgba(40,26,8,0.94), rgba(14,14,18,0.94))'
                : themeOverride.style?.background ?? 'rgba(8, 10, 14, 0.94)',
              backdropFilter: themeOverride.style?.backdropFilter ?? 'blur(20px)',
              WebkitBackdropFilter: themeOverride.style?.WebkitBackdropFilter ?? 'blur(20px)',
              color: themeOverride.style?.color ?? (isLight ? '#0F172A' : '#FFFFFF'),
              boxShadow: isBrightness
                ? 'inset 0 1px 0 rgba(253,230,138,0.22)'
                : 'inset 0 1px 0 rgba(255,255,255,0.12)',
            }}
          >
            <HudIcon hud={hud} accentHex={accentHex} />
            <span className="shrink-0 text-[11px] font-medium opacity-80">
              {isBrightness ? t('dynamic-island:notch.brightness') : t('dynamic-island:notch.volume')}
            </span>
            <div
              className="relative h-2 flex-1 overflow-hidden rounded-full"
              style={{
                background: isLight ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.16)',
              }}
            >
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full"
                initial={false}
                animate={{ width: `${hud.kind === 'volume' && hud.muted ? 0 : hud.value}%` }}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                style={{
                  background: isBrightness
                    ? 'linear-gradient(90deg, #F59E0B 0%, #FDE68A 100%)'
                    : `linear-gradient(90deg, ${accentHex}B8 0%, ${accentHex} 100%)`,
                  boxShadow: isBrightness
                    ? '0 0 10px rgba(251, 191, 36, 0.55)'
                    : `0 0 10px ${accentHex}66`,
                }}
              />
            </div>
            <span className="w-10 text-right text-xs font-semibold tabular-nums">
              {hud.kind === 'volume' && hud.muted
                ? t('dynamic-island:notch.muted')
                : `${hud.value}%`}
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function HudIcon({ hud, accentHex }: { hud: ActiveIslandHud; accentHex: string }) {
  if (hud.kind === 'brightness') return <Sun className="h-4 w-4 shrink-0 text-amber-300" />;
  if (hud.muted || hud.value === 0) return <VolumeX className="h-4 w-4 shrink-0 text-rose-400" />;
  const Icon = hud.value < 50 ? Volume1 : Volume2;
  return <Icon className="h-4 w-4 shrink-0" style={{ color: accentHex }} />;
}
