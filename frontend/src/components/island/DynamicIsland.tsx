import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BatteryCharging,
  Bell,
  Disc3,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sliders,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { motionTokens } from '../../animations/motion-tokens';
import { accessibleSpring } from '../../animations/reduced-motion';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import { tokens } from '../../design-system/tokens';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
  MediaSessionInfo,
} from '../../types/liquidGlass';

interface DynamicIslandProps {
  state: DynamicIslandState;
  spectrum?: AudioSpectrumFrame;
  accentHex?: string;
  darkMode?: boolean;
  onModeChange: (mode: DynamicIslandMode) => void;
  onUpdateMedia?: (media: MediaSessionInfo) => void;
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onSetVolume?: (percent: number) => void;
  onToggleMute?: (muted: boolean) => void;
  onToggleThemeMode?: () => void;
}

const ISLAND_DIMENSIONS: Record<DynamicIslandMode, { width: number; height: number; radius: number }> = {
  compact: { width: 232, height: 38, radius: 19 },
  system_status: { width: 356, height: 54, radius: 24 },
  notification: { width: 380, height: 84, radius: 26 },
  media: { width: 404, height: 156, radius: 28 },
  interactive: { width: 414, height: 176, radius: 28 },
  expanded: { width: 434, height: 218, radius: 30 },
};

function formatTime(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function DynamicIsland({
  state,
  spectrum,
  accentHex = '#00E5FF',
  darkMode = true,
  onModeChange,
  onUpdateMedia,
  onMediaAction,
  onSetVolume,
  onToggleMute,
  onToggleThemeMode,
}: DynamicIslandProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const [hovered, setHovered] = useState(false);
  const [interactionTick, setInteractionTick] = useState(0);
  const [localVol, setLocalVol] = useState(state.telemetry.volume_percent);
  const [localMuted, setLocalMuted] = useState(state.telemetry.muted);
  const [localMic, setLocalMic] = useState(state.telemetry.mic_active);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
  const volumeCommitTimer = useRef<number | null>(null);

  useEffect(() => {
    setLocalVol(state.telemetry.volume_percent);
    setLocalMuted(state.telemetry.muted);
    setLocalMic(state.telemetry.mic_active);
  }, [state.telemetry.volume_percent, state.telemetry.muted, state.telemetry.mic_active]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-collapse rule: if mouse is not hovering AND media is not actively playing,
  // collapse back to compact after 3s.
  useEffect(() => {
    if (state.mode === 'compact') return;
    if (hovered) return;
    if (state.mode === 'media' && state.media.is_playing) return;

    const timer = window.setTimeout(() => {
      onModeChange('compact');
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [state.mode, hovered, state.media.is_playing, interactionTick, onModeChange]);

  const bumpActivity = () => setInteractionTick((n) => n + 1);
  const dims = ISLAND_DIMENSIONS[state.mode];
  const materialStyle = buildGlassSurfaceStyle(state.config.material, {
    elevated: true,
    reflection: true,
    adaptiveTintHex: accentHex,
  });

  const spring = accessibleSpring(getSpring('bouncy'), reducedMotion);
  const fade = {
    duration: reducedMotion ? 0.06 : motionTokens.opacityDuration.fast,
    ease: motionTokens.easing.standard,
  };

  const vizEnabled = state.config.audio_visualization_enabled && state.media.is_playing;
  const rms = vizEnabled ? spectrum?.rms ?? 0 : 0;
  const bass = vizEnabled ? spectrum?.bass ?? 0 : 0;
  const treble = vizEnabled ? spectrum?.treble ?? 0 : 0;
  const bands = vizEnabled && spectrum?.bands?.length ? spectrum.bands : Array(12).fill(0.08);

  const handleVolumeChange = (nextVol: number) => {
    bumpActivity();
    setLocalVol(nextVol);
    if (volumeCommitTimer.current !== null) {
      window.clearTimeout(volumeCommitTimer.current);
    }
    volumeCommitTimer.current = window.setTimeout(() => {
      onSetVolume?.(nextVol);
    }, 45);
  };

  const progressPct =
    state.media.duration_seconds > 0
      ? Math.min(100, (state.media.progress_seconds / state.media.duration_seconds) * 100)
      : 0;

  const trackKey = `${state.media.title}::${state.media.artist}`;

  return (
    <motion.div
      onMouseEnter={() => {
        setHovered(true);
        bumpActivity();
      }}
      onMouseLeave={() => setHovered(false)}
      onMouseMove={bumpActivity}
      onClick={() => {
        bumpActivity();
        if (state.mode === 'compact') {
          onModeChange(state.media.is_playing ? 'media' : 'expanded');
        }
      }}
      initial={false}
      animate={{
        width: dims.width,
        height: dims.height,
        borderRadius: dims.radius,
        scale: hovered && state.mode === 'compact' && !reducedMotion ? 1.03 : 1,
      }}
      whileTap={state.mode === 'compact' && !reducedMotion ? { scale: 0.97 } : undefined}
      transition={spring}
      style={{
        ...materialStyle,
        boxShadow: tokens.glass.shadow.island,
        willChange: 'width, height, border-radius, transform',
      }}
      className="relative select-none overflow-hidden"
    >
      {/* A. Audio-Reactive Cyan & Teal Ambient Glow */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: vizEnabled ? Math.min(0.85, 0.22 + rms * 0.75) : 0,
          background: `radial-gradient(circle at 24% 50%, rgba(0, 229, 255, ${
            0.16 + bass * 0.35
          }), transparent 55%), radial-gradient(circle at 78% 45%, rgba(20, 184, 166, ${
            0.14 + treble * 0.3
          }), transparent 58%)`,
        }}
      />

      {/* C. Audio-Reactive Specular Glass Reflection */}
      <div
        className="pointer-events-none absolute inset-0 transition-transform duration-150"
        style={{
          opacity: vizEnabled ? 0.14 + rms * 0.22 : 0.06,
          background:
            'linear-gradient(115deg, transparent 22%, rgba(255,255,255,0.22) 48%, transparent 72%)',
          transform: `translateX(${vizEnabled ? (bass - treble) * 18 : 0}%)`,
        }}
      />

      <AnimatePresence mode="popLayout" initial={false}>
        {state.mode === 'compact' && (
          <motion.div
            key="compact"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="relative z-10 flex h-full cursor-pointer items-center justify-between px-3.5 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
              {state.media.artwork_data_url && state.media.has_session ? (
                <img
                  src={state.media.artwork_data_url}
                  alt=""
                  className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-white/25"
                />
              ) : (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor: state.media.is_playing ? '#00E5FF' : accentHex,
                    boxShadow: `0 0 10px ${state.media.is_playing ? '#00E5FF' : accentHex}`,
                  }}
                />
              )}
              <span
                style={TYPOGRAPHY_TOKENS['body-small']}
                className="max-w-[112px] truncate font-medium font-tabular"
              >
                {state.media.has_session && state.media.is_playing ? state.media.title : clockText}
              </span>
            </div>

            {vizEnabled ? (
              <div className="flex h-3.5 items-center gap-[2px]">
                {bands.slice(0, 5).map((val, idx) => (
                  <span
                    key={idx}
                    className="w-[2.5px] rounded-full bg-cyan-300"
                    style={{
                      height: '12px',
                      transform: `scaleY(${Math.max(0.22, val)})`,
                      transformOrigin: 'center',
                      transition: 'transform 70ms linear',
                    }}
                  />
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 opacity-80">
                {state.telemetry.network_connected ? (
                  <Wifi className="h-3 w-3" />
                ) : (
                  <WifiOff className="h-3 w-3 text-rose-400" />
                )}
                {state.telemetry.battery_percent !== undefined && (
                  <span style={TYPOGRAPHY_TOKENS.caption} className="font-tabular">
                    {state.telemetry.battery_percent}%
                  </span>
                )}
              </div>
            )}
          </motion.div>
        )}

        {state.mode === 'system_status' && (
          <motion.div
            key="system_status"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="relative z-10 flex h-full items-center justify-between px-4 text-xs"
          >
            <div className="flex items-center gap-3 font-tabular">
              <div className="flex items-center gap-1.5">
                <BatteryCharging className="h-4 w-4 text-emerald-400" />
                <span>{state.telemetry.battery_percent ?? 100}%</span>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  bumpActivity();
                  const nextMute = !localMuted;
                  setLocalMuted(nextMute);
                  onToggleMute?.(nextMute);
                }}
                className="flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 hover:bg-white/10"
              >
                {localVol === 0 || localMuted ? (
                  <VolumeX className="h-4 w-4 text-rose-400" />
                ) : (
                  <Volume2 className="h-4 w-4" style={{ color: accentHex }} />
                )}
                <span>{localVol}%</span>
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  bumpActivity();
                  setLocalMic((v) => !v);
                }}
                className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 hover:bg-white/10"
              >
                {localMic ? (
                  <Mic className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <MicOff className="h-3.5 w-3.5 opacity-60" />
                )}
                <span className="opacity-80">{localMic ? 'Mic On' : 'Muted'}</span>
              </button>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onModeChange('compact');
              }}
              className="rounded-full bg-white/10 p-1 hover:bg-white/20"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.div>
        )}

        {state.mode === 'notification' && (
          <motion.div
            key="notification"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="relative z-10 flex h-full items-center justify-between gap-3 px-4"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/15"
                style={{ backgroundColor: `${accentHex}24` }}
              >
                <Bell className="h-4 w-4" style={{ color: accentHex }} />
              </div>
              <div className="min-w-0">
                <p style={TYPOGRAPHY_TOKENS['micro-label']} className="opacity-65">
                  {state.active_notification?.app_name ?? 'WinTheme Studio'}
                </p>
                <p style={TYPOGRAPHY_TOKENS['body-medium']} className="truncate font-semibold">
                  {state.active_notification?.title ?? 'Theme Snapshot Saved'}
                </p>
                <p style={TYPOGRAPHY_TOKENS['body-small']} className="truncate opacity-75">
                  {state.active_notification?.body ?? 'Appearance backed up safely.'}
                </p>
              </div>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onModeChange('compact');
              }}
              className="rounded-full bg-white/10 p-1.5 hover:bg-white/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}

        {state.mode === 'media' && (
          <motion.div
            key="media"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="relative z-10 flex h-full flex-col justify-between p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <AnimatePresence mode="wait">
                <motion.div
                  key={trackKey}
                  initial={{ opacity: 0, x: 4 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -4 }}
                  transition={fade}
                  className="flex min-w-0 items-center gap-3"
                >
                  {state.media.artwork_data_url ? (
                    <img
                      src={state.media.artwork_data_url}
                      alt="Album artwork"
                      className="h-11 w-11 shrink-0 rounded-2xl border border-white/20 object-cover shadow-md"
                    />
                  ) : (
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/15"
                      style={{
                        background: `linear-gradient(135deg, ${accentHex}44, rgba(255,255,255,0.08))`,
                      }}
                    >
                      <Disc3
                        className={`h-5 w-5 ${state.media.is_playing ? 'animate-spin' : ''}`}
                        style={{ animationDuration: '6s' }}
                      />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p style={TYPOGRAPHY_TOKENS['body-medium']} className="truncate font-semibold">
                      {state.media.title}
                    </p>
                    <p style={TYPOGRAPHY_TOKENS['body-small']} className="truncate opacity-70">
                      {state.media.artist}
                    </p>
                  </div>
                </motion.div>
              </AnimatePresence>

              {/* B. Live 12-band FFT Spectrum Bars */}
              <div className="flex items-center gap-2">
                {state.config.audio_visualization_enabled && (
                  <div className="flex h-7 items-end gap-[2.5px] px-1">
                    {bands.map((val, idx) => (
                      <span
                        key={idx}
                        className="w-[2.5px] rounded-full"
                        style={{
                          height: '24px',
                          background: idx < 4 ? '#00E5FF' : idx < 8 ? '#2DD4BF' : '#99F6E4',
                          transform: `scaleY(${Math.max(0.14, state.media.is_playing ? val : 0.14)})`,
                          transformOrigin: 'bottom',
                          transition: 'transform 75ms linear',
                        }}
                      />
                    ))}
                  </div>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onModeChange('compact');
                  }}
                  className="rounded-full bg-white/10 p-1.5 hover:bg-white/20"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${progressPct}%`, backgroundColor: accentHex }}
                />
              </div>
              <div
                style={TYPOGRAPHY_TOKENS.caption}
                className="flex items-center justify-between font-tabular opacity-80"
              >
                <span>{formatTime(state.media.progress_seconds)}</span>
                <div className="flex items-center gap-3">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      bumpActivity();
                      if (onMediaAction) {
                        onMediaAction('previous');
                      } else {
                        onUpdateMedia?.({
                          ...state.media,
                          progress_seconds: Math.max(0, state.media.progress_seconds - 15),
                        });
                      }
                    }}
                    className="hover:opacity-100"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      bumpActivity();
                      if (onMediaAction) {
                        onMediaAction('toggle');
                      } else {
                        onUpdateMedia?.({ ...state.media, is_playing: !state.media.is_playing });
                      }
                    }}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-slate-950 shadow"
                  >
                    {state.media.is_playing ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
                    )}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      bumpActivity();
                      if (onMediaAction) {
                        onMediaAction('next');
                      } else {
                        onUpdateMedia?.({
                          ...state.media,
                          progress_seconds: Math.min(
                            state.media.duration_seconds,
                            state.media.progress_seconds + 15
                          ),
                        });
                      }
                    }}
                    className="hover:opacity-100"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                </div>
                <span>{formatTime(state.media.duration_seconds)}</span>
              </div>
            </div>
          </motion.div>
        )}

        {(state.mode === 'interactive' || state.mode === 'expanded') && (
          <motion.div
            key={state.mode}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="relative z-10 flex h-full flex-col justify-between p-4"
            onClick={(e) => {
              e.stopPropagation();
              bumpActivity();
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4" style={{ color: accentHex }} />
                <span style={TYPOGRAPHY_TOKENS['body-medium']} className="font-semibold">
                  Liquid Glass Control
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {(['media', 'system_status', 'compact'] as DynamicIslandMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => onModeChange(m)}
                    style={TYPOGRAPHY_TOKENS.caption}
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 capitalize hover:bg-white/15"
                  >
                    {m === 'system_status' ? 'Status' : m === 'compact' ? 'Collapse' : m}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <button
                onClick={() => {
                  bumpActivity();
                  setLocalMic((v) => !v);
                }}
                className={`flex flex-col items-start gap-1 rounded-2xl border p-2.5 transition ${
                  localMic
                    ? 'border-amber-400/40 bg-amber-400/15'
                    : 'border-white/10 bg-white/5 hover:bg-white/10'
                }`}
              >
                {localMic ? <Mic className="h-4 w-4 text-amber-300" /> : <MicOff className="h-4 w-4" />}
                <span className="font-medium">{localMic ? 'Mic Active' : 'Mic Muted'}</span>
              </button>

              <button
                onClick={() => {
                  bumpActivity();
                  onToggleThemeMode?.();
                }}
                className="flex flex-col items-start gap-1 rounded-2xl border border-white/10 bg-white/5 p-2.5 transition hover:bg-white/10"
              >
                {darkMode ? (
                  <Moon className="h-4 w-4" style={{ color: accentHex }} />
                ) : (
                  <Sun className="h-4 w-4 text-amber-300" />
                )}
                <span className="font-medium">{darkMode ? 'Dark Mode' : 'Light Mode'}</span>
              </button>

              <div className="flex flex-col items-start gap-1 rounded-2xl border border-white/10 bg-white/5 p-2.5 font-tabular">
                <BatteryCharging className="h-4 w-4 text-emerald-400" />
                <span className="font-medium">
                  {state.telemetry.battery_percent ?? 100}% · {state.telemetry.on_ac_power ? 'AC' : 'Bat'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2">
              <button
                onClick={() => {
                  bumpActivity();
                  const nextMute = !localMuted;
                  setLocalMuted(nextMute);
                  onToggleMute?.(nextMute);
                }}
                className="shrink-0 hover:opacity-80"
              >
                {localMuted || localVol === 0 ? (
                  <VolumeX className="h-4 w-4 text-rose-400" />
                ) : (
                  <Volume2 className="h-4 w-4" style={{ color: accentHex }} />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={localVol}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="h-1.5 flex-1 accent-sky-400"
              />
              <span className="w-8 text-right font-tabular text-[11px]">{localVol}%</span>
            </div>

            {state.mode === 'expanded' && (
              <div
                style={TYPOGRAPHY_TOKENS.caption}
                className="flex items-center justify-between font-tabular opacity-75"
              >
                <span>
                  CPU {state.telemetry.cpu_usage_percent.toFixed(0)}% · RAM{' '}
                  {state.telemetry.memory_usage_percent.toFixed(0)}%
                </span>
                <span>{clockText}</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
