import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Droplet, Frame, Image as ImageIcon, Palette, Sparkles } from 'lucide-react';
import { useI18n } from '../../localization';
import type { LightingLevel } from './FullscreenLighting';
import { BACKDROP_BLUR_MAX, BACKDROP_BLUR_MIN, type FullscreenBackdrop } from './fullscreenBackdrop';
import { useGlassSkin, type FullscreenTheme } from './fullscreenTheme';
import {
  FULLSCREEN_VISUALIZER_MODES,
  type FullscreenVisualizerMode,
} from './fullscreenVisualizerPresets';

interface FullscreenSettingsProps {
  open: boolean;
  onClose: () => void;
  theme: FullscreenTheme;
  onTheme: (v: FullscreenTheme) => void;
  backdrop: FullscreenBackdrop;
  onBackdrop: (v: FullscreenBackdrop) => void;
  blur: number;
  onBlur: (v: number) => void;
  lightingLevel: LightingLevel;
  onLightingLevel: (v: LightingLevel) => void;
  vizMode: FullscreenVisualizerMode;
  onVizMode: (v: FullscreenVisualizerMode) => void;
  lightingAvailable: boolean;
  /** Player accent, CSS colour. */
  accent: string;
  reducedMotion: boolean;
}

/**
 * The player's settings, as a centred sheet in the style of Apple's grouped settings: inset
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
  theme,
  onTheme,
  backdrop,
  onBackdrop,
  blur,
  onBlur,
  lightingLevel,
  onLightingLevel,
  vizMode,
  onVizMode,
  lightingAvailable,
  accent,
  reducedMotion,
}: FullscreenSettingsProps) {
  const { t } = useI18n();
  const k = (key: string) => t(`dynamic-island:fullscreenPlayer.${key}`);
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
      className={`relative w-[min(540px,92vw)] px-5 pb-6 pt-4 text-white ${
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
      <header className="relative mb-4 flex h-10 items-center justify-center">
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

      <Group label={k('sectionAppearance')} glass={!!glass}>
        <Row icon={<Palette className="h-[15px] w-[15px]" />} tile="#5E5CE6" label={k('theme')}>
          <Segmented
            name="theme"
            value={theme}
            onChange={onTheme}
            options={[
              { value: 'classic', label: k('themeClassicShort') },
              { value: 'liquid_glass', label: k('themeGlassShort') },
            ]}
          />
        </Row>
      </Group>

      <Group label={k('sectionBackground')} footer={k('backdropFooter')} glass={!!glass}>
        <Row icon={<ImageIcon className="h-[15px] w-[15px]" />} tile="#30B0C7" label={k('backdrop')}>
          <Segmented
            name="backdrop"
            value={backdrop}
            onChange={onBackdrop}
            options={[
              { value: 'ambient', label: k('backdropAmbient') },
              { value: 'fluid', label: k('backdropFluid') },
              { value: 'artwork', label: k('backdropArtwork') },
            ]}
          />
        </Row>
        <Row
          icon={<Droplet className="h-[15px] w-[15px]" />}
          tile="#0A84FF"
          label={k('backdropBlur')}
          disabled={backdrop !== 'artwork'}
          below={
            backdrop === 'artwork' ? (
              <Slider value={blur} min={BACKDROP_BLUR_MIN} max={BACKDROP_BLUR_MAX} onChange={onBlur} accent={accent} label={k('backdropBlur')} />
            ) : (
              <p className="text-[12.5px] text-white/45">{k('backdropBlurHint')}</p>
            )
          }
        >
          <span className="min-w-[3ch] text-right text-[15px] tabular-nums text-white/55">
            {backdrop === 'artwork' ? blur : '—'}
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
            onChange={onLightingLevel}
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
          disabled={!lightingAvailable || lightingLevel === 'off'}
          below={
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {FULLSCREEN_VISUALIZER_MODES.map((modeId) => {
                const active = vizMode === modeId;
                return (
                  <button
                    key={modeId}
                    type="button"
                    data-fs-viz-option={modeId}
                    disabled={!lightingAvailable || lightingLevel === 'off'}
                    onClick={() => onVizMode(modeId)}
                    className={`rounded-xl border px-2.5 py-1.5 text-left text-[12px] font-medium transition ${
                      active
                        ? 'border-white/50 bg-white/22 text-white shadow'
                        : 'border-white/10 bg-white/[0.05] text-white/65 hover:bg-white/12 hover:text-white'
                    }`}
                  >
                    {k(`vizModes.${modeId}`)}
                  </button>
                );
              })}
            </div>
          }
        />
      </Group>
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
        <span className="min-w-0 flex-1 truncate text-[15px] text-white/92">{label}</span>
        {children}
      </div>
      {below && <div className="mt-2 pl-[40px]">{below}</div>}
    </div>
  );
}

interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/**
 * iOS-style segmented control: equal segments, one thumb sliding under the selected one.
 * The thumb moves with a CSS transform (not a shared-layout animation, which kept the sheet
 * from ever being removed after its exit animation).
 */
function Segmented<T extends string>({
  name,
  value,
  onChange,
  options,
  disabled = false,
}: {
  name: string;
  value: T;
  onChange: (v: T) => void;
  options: SegmentOption<T>[];
  disabled?: boolean;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      data-fs-segmented={name}
      aria-disabled={disabled || undefined}
      className="relative grid shrink-0 rounded-[9px] bg-white/[0.1] p-[2px]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(74px, 1fr))` }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-[2px] left-[2px] top-[2px] rounded-[7px] bg-[#636366] shadow-[0_3px_8px_rgba(0,0,0,0.25),0_1px_1px_rgba(0,0,0,0.2)] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{
          width: `calc((100% - 4px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-fs-option={o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`relative rounded-[7px] px-3 py-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
              active ? 'text-white' : 'text-white/70 hover:text-white'
            }`}
          >
            <span className="whitespace-nowrap">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Thin Apple-style slider: filled track in the accent, large white knob. */
function Slider({
  value,
  min,
  max,
  onChange,
  accent,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  accent: string;
  label: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <>
      <style>{`
.fs-slider { -webkit-appearance: none; appearance: none; background: transparent; height: 28px; }
.fs-slider:focus { outline: none; }
.fs-slider::-webkit-slider-runnable-track { height: 4px; border-radius: 9999px; background: var(--fs-track); }
.fs-slider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 24px; height: 24px; margin-top: -10px; border-radius: 9999px; background: #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.35), 0 0 0 0.5px rgba(0,0,0,0.08); transition: transform .12s ease; }
.fs-slider:active::-webkit-slider-thumb { transform: scale(1.08); }
.fs-slider:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px rgba(255,255,255,0.35), 0 2px 6px rgba(0,0,0,0.35); }
`}</style>
      <input
        type="range"
        data-fs-blur-slider
        aria-label={label}
        className="fs-slider w-full"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={
          {
            '--fs-track': `linear-gradient(90deg, ${accent} 0%, ${accent} ${pct}%, rgba(255,255,255,0.18) ${pct}%, rgba(255,255,255,0.18) 100%)`,
          } as CSSProperties
        }
      />
    </>
  );
}
