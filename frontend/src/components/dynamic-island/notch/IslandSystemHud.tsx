import { AnimatePresence, motion } from 'framer-motion';
import { Sun, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useI18n } from '../../../localization';
import type { ActiveIslandHud } from './useIslandHud';

interface IslandSystemHudProps {
  hud: ActiveIslandHud | null;
  radius: number;
  accentHex: string;
}

/**
 * MediaMate / NotchNook-style volume & brightness HUD drawn over the island itself, so the
 * island replaces the Windows OSD. Fits even the 42px compact pill.
 */
export function IslandSystemHud({ hud, radius, accentHex }: IslandSystemHudProps) {
  const { t } = useI18n();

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
            className="flex h-full max-h-[64px] w-full items-center gap-3 px-4 text-white"
            style={{
              borderRadius: radius,
              background: 'rgba(8, 10, 14, 0.94)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.10)',
            }}
          >
            <HudIcon hud={hud} accentHex={accentHex} />
            <span className="sr-only">
              {hud.kind === 'volume' ? t('dynamic-island:notch.volume') : t('dynamic-island:notch.brightness')}
            </span>
            <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full"
                initial={false}
                animate={{ width: `${hud.kind === 'volume' && hud.muted ? 0 : hud.value}%` }}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                style={{ background: hud.kind === 'brightness' ? '#FDE68A' : accentHex }}
              />
            </div>
            <span className="w-9 text-right text-xs font-semibold tabular-nums">
              {hud.kind === 'volume' && hud.muted ? t('dynamic-island:notch.muted') : `${hud.value}`}
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function HudIcon({ hud, accentHex }: { hud: ActiveIslandHud; accentHex: string }) {
  if (hud.kind === 'brightness') return <Sun className="h-4 w-4 shrink-0 text-amber-200" />;
  if (hud.muted || hud.value === 0) return <VolumeX className="h-4 w-4 shrink-0 text-rose-300" />;
  const Icon = hud.value < 50 ? Volume1 : Volume2;
  return <Icon className="h-4 w-4 shrink-0" style={{ color: accentHex }} />;
}
