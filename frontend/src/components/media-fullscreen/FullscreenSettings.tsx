import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, Droplet, Frame, Image as ImageIcon, Palette, SlidersHorizontal, Sparkles, Wind } from 'lucide-react';
import { useI18n } from '../../localization';
import { BACKDROP_BLUR_MAX, BACKDROP_BLUR_MIN } from './fullscreenBackdrop';
import { useGlassSkin } from './fullscreenTheme';
import { FULLSCREEN_VISUALIZER_MODES, SILK_STYLES } from './fullscreenVisualizerPresets';
import { Choices, Segmented, Slider } from './personalization/controls';
import { SETTINGS, type ConfigPatch, type FullscreenConfig } from './personalization/schema';

interface FullscreenSettingsProps {
  open: boolean;
  onClose: () => void;
  /** Values of the view on screen; changes apply at once. */
  cfg: FullscreenConfig;
  onChange: (patch: ConfigPatch) => void;
  onOpenStudio: () => void;
  /** A picture of the user's own is stored and can be picked as background. */
  hasImage: boolean;
  lightingAvailable: boolean;
  /** Player accent, CSS colour. */
  accent: string;
  reducedMotion: boolean;
}

/**
 * The player's quick settings (the few that change most; the Personalization Studio has them all),
 * as a centred sheet in the style of Apple's grouped settings: inset
 * groups of rows, segmented controls and a slider. Dark translucent in the classic theme, Liquid
 * Glass in the glass theme.
 */
export function FullscreenSettings(props: FullscreenSettingsProps) {
  const { open, onClose, reducedMotion } = props;
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="fs-settings"
          className="fixed inset-0 z-50 flex items-center justify-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.22 }}
          // Click on the dimmed area closes; clicks inside the sheet do not reach here.
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          style={{ background: 'rgba(0,0,0,0.38)' }}
        >
          <Sheet {...props} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Sheet({
  onClose,
  cfg,
  onChange,
  onOpenStudio,
  hasImage,
  lightingAvailable,
  accent,
  reducedMotion,
}: FullscreenSettingsProps) {
  const { t } = useI18n();
  const k = (key: string) => t(`dynamic-island:fullscreenPlayer.${key}`);
  const theme = cfg['theme.skin'];
  const background = cfg['background.type'];
  const picture = background === 'artwork' || background === 'image';
  const lightingLevel = cfg['viz.level'];
  const vizMode = cfg['viz.mode'];
  const lightOff = !lightingAvailable || lightingLevel === 'off';
  const titleId = useId();
  const glass = useGlassSkin('sheet', theme === 'liquid_glass');
  const doneRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => doneRef.current?.focus(), []);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-fs-settings={theme}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 6 }}
      transition={reducedMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 420, damping: 34 }}
      className={`relative flex max-h-[94vh] w-[min(540px,92vw)] flex-col px-5 pb-6 pt-4 text-white ${
        glass ? '' : 'rounded-[30px] border border-white/10 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]'
      }`}
      style={
        glass?.style ?? {
          background: 'rgba(28,28,30,0.84)',
          backdropFilter: 'blur(44px) saturate(1.8)',
          WebkitBackdropFilter: 'blur(44px) saturate(1.8)',
        }
      }
    >
      {glass?.layers}
      <header className="relative mb-4 flex h-10 shrink-0 items-center justify-center">
        <h2 id={titleId} className="text-[17px] font-semibold tracking-[-0.01em]">
          {k('settingsTitle')}
        </h2>
        <button
          ref={doneRef}
          type="button"
          data-fs-settings-done
          onClick={onClose}
          className="absolute right-0 rounded-full px-3 py-1.5 text-[15px] font-semibold transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          style={{ color: accent }}
        >
          {k('done')}
        </button>
      </header>

      {/* Low screens scroll the groups under the title. */}
      <div className="relative -mx-5 -mb-2 min-h-0 overflow-y-auto px-5 pb-2 [scrollbar-width:none]">

        <Group label={k('sectionAppearance')} glass={!!glass}>
          <Row icon={<Palette className="h-[15px] w-[15px]" />} tile="#5E5CE6" label={k('theme')}>
            <Segmented
              name="theme"
              value={theme}
              onChange={(v) => onChange({ 'theme.skin': v })}
              options={[
                { value: 'classic', label: k('themeClassicShort') },
                { value: 'liquid_glass', label: k('themeGlassShort') },
              ]}
            />
          </Row>
        </Group>

        <Group label={k('sectionBackground')} footer={k('backdropFooter')} glass={!!glass}>
          <Row
            icon={<ImageIcon className="h-[15px] w-[15px]" />}
            tile="#30B0C7"
            label={k('backdrop')}
            below={
              <Choices
                name="backdrop"
                value={background}
                values={SETTINGS['background.type'].options.filter((v) => v !== 'image' || hasImage)}
                onChange={(v) => onChange({ 'background.type': v })}
                label={(id) => t(`player-studio:set.background.type.opt.${id}`)}
                disabled={false}
              />
            }
          />
          <Row
            icon={<Droplet className="h-[15px] w-[15px]" />}
            tile="#0A84FF"
            label={k('backdropBlur')}
            disabled={!picture}
            below={
              picture ? (
                <Slider
                  value={cfg['background.blur']}
                  min={BACKDROP_BLUR_MIN}
                  max={BACKDROP_BLUR_MAX}
                  onChange={(v) => onChange({ 'background.blur': v })}
                  accent={accent}
                  label={k('backdropBlur')}
                />
              ) : (
                <p className="text-[12.5px] text-white/45">{k('backdropBlurHint')}</p>
              )
            }
          >
            <span className="min-w-[3ch] text-right text-[15px] tabular-nums text-white/55">
              {picture ? cfg['background.blur'] : '—'}
            </span>
          </Row>
        </Group>

        <Group
          label={k('sectionLighting')}
          footer={lightingAvailable ? k('lightingFooter') : k('lightingUnavailable')}
          glass={!!glass}
        >
          <Row
            icon={<Sparkles className="h-[15px] w-[15px]" />}
            tile="#FF9F0A"
            label={k('lightingRow')}
            disabled={!lightingAvailable}
          >
            <Segmented
              name="lighting"
              value={lightingLevel}
              onChange={(v) => onChange({ 'viz.level': v })}
              disabled={!lightingAvailable}
              options={[
                { value: 'off', label: k('lightingOffShort') },
                { value: 'soft', label: k('lightingSoftShort') },
                { value: 'vivid', label: k('lightingVividShort') },
              ]}
            />
          </Row>
          <Row
            icon={<Frame className="h-[15px] w-[15px]" />}
            tile="#AF52DE"
            label={k('vizModeRow')}
            disabled={lightOff}
            below={
              <Choices
                name="viz"
                value={vizMode}
                values={FULLSCREEN_VISUALIZER_MODES}
                onChange={(v) => onChange({ 'viz.mode': v })}
                label={(id) => k(`vizModes.${id}`)}
                disabled={lightOff}
              />
            }
          />
          {vizMode === 'satin' && (
            <Row
              icon={<Wind className="h-[15px] w-[15px]" />}
              tile="#FF375F"
              label={k('silkStyleRow')}
              disabled={lightOff}
              below={
                <Choices
                  name="silk"
                  value={cfg['viz.silkStyle']}
                  values={SILK_STYLES}
                  onChange={(v) => onChange({ 'viz.silkStyle': v })}
                  label={(id) => k(`silkStyles.${id}`)}
                  disabled={lightOff}
                />
              }
            />
          )}
        </Group>

        <button
          type="button"
          data-fs-settings-studio
          onClick={onOpenStudio}
          className="mt-5 flex w-full items-center gap-3 rounded-[16px] bg-white/[0.07] px-4 py-3 text-left transition hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <span aria-hidden className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[8px] text-white" style={{ background: '#FF375F' }}>
            <SlidersHorizontal className="h-[15px] w-[15px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] text-white/[0.92]">{t('player-studio:title')}</span>
            <span className="block text-[12.5px] text-white/45">{t('player-studio:openHint')}</span>
          </span>
          <ChevronRight className="h-4 w-4 text-white/40" />
        </button>
      </div>
    </motion.div>
  );
}

function Group({
  label,
  footer,
  glass,
  children,
}: {
  label: string;
  footer?: string;
  glass: boolean;
  children: ReactNode;
}) {
  return (
    <section className="relative mt-5 first-of-type:mt-0">
      <h3 className="mb-1.5 px-4 text-[12px] font-medium uppercase tracking-[0.04em] text-white/45">{label}</h3>
      <div
        className={`divide-y overflow-hidden rounded-[16px] ${
          glass ? 'divide-white/10 border border-white/10 bg-white/[0.07]' : 'divide-white/[0.08] bg-white/[0.07]'
        }`}
      >
        {children}
      </div>
      {footer && <p className="mt-1.5 px-4 text-[12px] leading-snug text-white/40">{footer}</p>}
    </section>
  );
}

function Row({
  icon,
  tile,
  label,
  disabled = false,
  below,
  children,
}: {
  icon: ReactNode;
  tile: string;
  label: string;
  disabled?: boolean;
  below?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="px-4 py-2.5">
      <div className={`flex min-h-[32px] items-center gap-3 ${disabled ? 'opacity-50' : ''}`}>
        <span
          aria-hidden
          className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[8px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
          style={{ background: tile }}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate text-[15px] text-white/[0.92]">{label}</span>
        {children}
      </div>
      {below && <div className="mt-2 pl-[40px]">{below}</div>}
    </div>
  );
}
