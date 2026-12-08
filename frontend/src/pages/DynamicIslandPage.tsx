import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { Bell, Monitor, Sliders, Sparkles, Wand2 } from 'lucide-react';
import { DynamicIsland } from '../components/dynamic-island/DynamicIsland';
import { LightingStudioPanel } from '../components/dynamic-island/LightingStudioPanel';
import { IslandGlassMaterialPanel } from '../components/dynamic-island/IslandGlassMaterialPanel';
import { EntranceAnimationPanel } from '../components/dynamic-island/EntranceAnimationPanel';
import type { EntrancePresetId } from '../animations/entrance/entrance-presets';
import { GlassButton, GlassPanel, GlassToggle } from '../components/glass';
import { useI18n } from '../localization';
import { isTauriRuntime } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';
import type {
  DefaultMediaPresentation,
  DynamicIslandMode,
  GlassMaterialVariant,
  IslandAppearanceMode,
  IslandHorizontalAnchor,
  LightingStudioConfig,
} from '../types/liquidGlass';

const APPEARANCE_MODES: IslandAppearanceMode[] = ['notch', 'dynamic_island', 'adaptive'];
const MEDIA_PRESENTATIONS: DefaultMediaPresentation[] = [
  'compact_pill',
  'compact_bar',
  'lyrics_card',
  'radial_studio',
  'vinyl_deck',
  'artwork_hero',
];

const MODE_IDS: DynamicIslandMode[] = [
  'compact',
  'media',
  'expanded',
  'interactive',
  'notification',
  'system_status',
];

const STAGE_BACKDROPS = [
  {
    id: 'cyan-flow',
    tone: 'dark' as const,
    bg: 'radial-gradient(circle at 20% 25%, rgba(56,189,248,0.52) 0%, transparent 48%), radial-gradient(circle at 80% 70%, rgba(20,184,166,0.48) 0%, transparent 52%), linear-gradient(135deg, #0A192F 0%, #071120 100%)',
  },
  {
    id: 'obsidian',
    tone: 'dark' as const,
    bg: 'radial-gradient(circle at 75% 22%, rgba(99,102,241,0.34) 0%, transparent 45%), radial-gradient(circle at 28% 80%, rgba(14,165,233,0.28) 0%, transparent 50%), linear-gradient(145deg, #0D1117 0%, #05070B 100%)',
  },
  {
    id: 'sunset',
    tone: 'dark' as const,
    bg: 'radial-gradient(circle at 28% 30%, rgba(251,146,60,0.58) 0%, transparent 45%), radial-gradient(circle at 74% 35%, rgba(168,85,247,0.55) 0%, transparent 50%), linear-gradient(135deg, #1E1B4B 0%, #3B0764 100%)',
  },
  {
    id: 'daylight',
    tone: 'light' as const,
    bg: 'radial-gradient(circle at 25% 25%, rgba(56,189,248,0.45) 0%, transparent 50%), radial-gradient(circle at 75% 75%, rgba(167,139,250,0.40) 0%, transparent 52%), linear-gradient(135deg, #E2E8F0 0%, #CBD5E1 100%)',
  },
];

export function DynamicIslandPage() {
  const { t } = useI18n();
  const workspace = useAppStore((s) => s.workspace);
  const islandState = useAppStore((s) => s.islandState);
  const displays = useAppStore((s) => s.displays);
  const appearance = useAppStore((s) => s.appearance);
  const setIslandMode = useAppStore((s) => s.setIslandMode);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const saveWorkspace = useAppStore((s) => s.saveWorkspace);
  const pushIslandNotification = useAppStore((s) => s.pushIslandNotification);
  const dismissIslandNotification = useAppStore((s) => s.dismissIslandNotification);
  const updateIslandMedia = useAppStore((s) => s.updateIslandMedia);
  const setSystemVolume = useAppStore((s) => s.setSystemVolume);
  const setSystemMute = useAppStore((s) => s.setSystemMute);
  const updateAppearance = useAppStore((s) => s.updateAppearance);
  const controlMediaSession = useAppStore((s) => s.controlMediaSession);
  const seekMediaSession = useAppStore((s) => s.seekMediaSession);
  const selectMediaSession = useAppStore((s) => s.selectMediaSession);
  const setSystemBrightness = useAppStore((s) => s.setSystemBrightness);

  const [entranceReplay, setEntranceReplay] = useState<{ nonce: number; preset?: EntrancePresetId | null }>({ nonce: 0 });
  const [activeTab, setActiveTab] = useState<'stage' | 'lighting'>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'lighting' ? 'lighting' : 'stage'
  );
  const requestedIslandTab = useAppStore((s) => s.requestedIslandTab);
  const setRequestedIslandTab = useAppStore((s) => s.setRequestedIslandTab);
  useEffect(() => {
    if (requestedIslandTab) {
      setActiveTab(requestedIslandTab);
      setRequestedIslandTab(null);
    }
  }, [requestedIslandTab, setRequestedIslandTab]);
  const [notifTitle, setNotifTitle] = useState(() => t('dynamic-island:notifications.testTitle'));
  const [notifBody, setNotifBody] = useState(() => t('dynamic-island:notifications.testBody'));
  const [backdropId, setBackdropId] = useState<string>('cyan-flow');
  const [stagePopoverOpen, setStagePopoverOpen] = useState(false);
  const [stageSilhouette, setStageSilhouette] = useState<'notch' | 'dynamic_island'>('dynamic_island');

  const activeBackdrop = STAGE_BACKDROPS.find((b) => b.id === backdropId) ?? STAGE_BACKDROPS[0];

  useEffect(() => {
    const onBrowserNav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: string }>).detail;
      if (detail?.tab === 'lighting' || detail?.tab === 'stage') {
        setActiveTab(detail.tab);
      }
    };
    window.addEventListener('wintheme:navigate', onBrowserNav);

    if (!isTauriRuntime()) {
      return () => window.removeEventListener('wintheme:navigate', onBrowserNav);
    }

    let unlistenTab: (() => void) | undefined;
    void listen<string>('studio:island-tab', (ev) => {
      if (ev.payload === 'lighting' || ev.payload === 'stage') {
        setActiveTab(ev.payload);
      }
    }).then((fn) => {
      unlistenTab = fn;
    });

    return () => {
      window.removeEventListener('wintheme:navigate', onBrowserNav);
      unlistenTab?.();
    };
  }, []);

  if (!islandState || !workspace) return null;
  const accent = appearance?.accent_color ?? '#38BDF8';
  const darkMode = (appearance?.app_mode ?? 'dark') === 'dark';
  const cfg = islandState.config;
  // Same definition as the System Tray ("enabled && overlay_window_open"): the overlay only opens
  // when both are set, so toggling one of them alone left the app and the tray disagreeing.
  const overlayActive = cfg.enabled && cfg.overlay_window_open;

  const handleToggleThemeMode = () => {
    if (!appearance) return;
    const nextMode = appearance.app_mode === 'dark' ? 'light' : 'dark';
    void updateAppearance({
      app_mode: nextMode,
      system_mode: nextMode,
      accent_color: appearance.accent_color,
      transparency_enabled: appearance.transparency_enabled,
      colorize_titlebars: appearance.colorize_titlebars,
      colorize_taskbar: appearance.colorize_taskbar,
    });
  };

  const handleLightingChange = (nextLighting: LightingStudioConfig) => {
    void saveWorkspace({ ...workspace, lighting: nextLighting });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {t('dynamic-island:pageTitle')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('dynamic-island:pageSubtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex rounded-xl border border-white/10 bg-white/5 p-1 text-xs">
            <button
              onClick={() => setActiveTab('stage')}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                activeTab === 'stage' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t('dynamic-island:tabs.stage')}
            </button>
            <button
              onClick={() => setActiveTab('lighting')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                activeTab === 'lighting'
                  ? 'bg-cyan-400/20 text-cyan-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              {t('dynamic-island:tabs.lighting')}
            </button>
          </div>

          <GlassButton
            variant="primary"
            accentHex={accent}
            onClick={() =>
              void updateIslandConfig({
                ...cfg,
                enabled: !overlayActive,
                overlay_window_open: !overlayActive,
              })
            }
          >
            <Sparkles className="h-3.5 w-3.5" />
            {overlayActive
              ? t('dynamic-island:overlay.close')
              : t('dynamic-island:overlay.open')}
          </GlassButton>
        </div>
      </div>

      {/* Live Interactive Stage */}
      <GlassPanel
        variant="regular"
        elevated
        allowOverflow
        className="space-y-4 p-6"
        adaptiveTintHex={accent}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-white">
            {t('dynamic-island:stage.title')}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {MODE_IDS.map((modeId) => (
              <button
                key={modeId}
                onClick={() => void setIslandMode(modeId)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  islandState.mode === modeId
                    ? 'border-sky-400/60 bg-sky-400/20 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {t(`dynamic-island:modes.${modeId}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
          <span className="text-[11px] text-slate-400">
            {t('dynamic-island:stage.backdropLabel')}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {STAGE_BACKDROPS.map((b) => (
              <button
                key={b.id}
                onClick={() => setBackdropId(b.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  backdropId === b.id
                    ? 'border-cyan-400/60 bg-cyan-400/20 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {t(`dynamic-island:backdrops.${b.id}`)}
              </button>
            ))}
          </div>
        </div>

        <motion.div
          animate={{ paddingTop: stageSilhouette === 'notch' ? 0 : 24 }}
          transition={
            islandState.telemetry.reduced_motion
              ? { duration: 0.08, ease: 'linear' }
              : { type: 'spring', stiffness: 320, damping: 28, mass: 0.9 }
          }
          onClick={() => {
            if (islandState.mode !== 'compact' && !stagePopoverOpen) {
              void setIslandMode('compact');
            }
          }}
          className={`relative flex items-start justify-center rounded-2xl border border-white/10 px-4 pb-8 transition-[min-height] duration-300 ${
            islandState.mode === 'media'
              ? 'min-h-[520px]'
              : stagePopoverOpen
              ? 'min-h-[470px]'
              : islandState.mode === 'expanded'
              ? 'min-h-[380px]'
              : 'min-h-[250px]'
          }`}
          style={{ background: activeBackdrop.bg }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
          >
            {/* Subtle Apple WWDC-style reference grid to reveal optical blur, translucency & lens rim */}
            <div
              className="absolute inset-0"
              style={{
                backgroundImage:
                  activeBackdrop.tone === 'light'
                    ? 'linear-gradient(to right, rgba(15,23,42,0.09) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,23,42,0.09) 1px, transparent 1px)'
                    : 'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
                backgroundSize: '44px 44px',
                backgroundPosition: 'center top',
              }}
            />
            <div
              className={`absolute left-1/2 top-5 h-24 w-80 -translate-x-1/2 rounded-full blur-xl ${
                backdropId === 'obsidian'
                  ? 'bg-gradient-to-r from-indigo-500/35 via-slate-300/20 to-sky-400/35'
                  : backdropId === 'sunset'
                  ? 'bg-gradient-to-r from-orange-400/65 via-rose-400/50 to-purple-500/60'
                  : backdropId === 'daylight'
                  ? 'bg-gradient-to-r from-sky-400/55 via-amber-200/45 to-violet-400/55'
                  : 'bg-gradient-to-r from-cyan-400/55 via-sky-300/40 to-teal-300/55'
              }`}
            />
          </div>

          <DynamicIsland
            state={islandState}
            lighting={workspace.lighting}
            accentHex={accent}
            darkMode={darkMode}
            tone={activeBackdrop.tone}
            onSilhouetteChange={setStageSilhouette}
            entranceReplay={entranceReplay}
            onDismissNotification={(id) => void dismissIslandNotification(id)}
            onModeChange={(mode) => void setIslandMode(mode)}
            onUpdateMedia={(media) => void updateIslandMedia(media)}
            onMediaAction={(action) => void controlMediaSession(action)}
            onSeekMedia={(pos) => seekMediaSession(pos)}
            onSelectSession={(sid) => void selectMediaSession(sid)}
            onSetVolume={(pct) => void setSystemVolume(pct)}
            onToggleMute={(muted) => void setSystemMute(muted)}
            onSetBrightness={(pct) => void setSystemBrightness(pct)}
            onToggleThemeMode={handleToggleThemeMode}
            onChangeLighting={(patch) =>
              handleLightingChange({ ...workspace.lighting, ...patch })
            }
            onToggleAudioReactivity={(enabled) =>
              handleLightingChange({
                ...workspace.lighting,
                audio_reactivity_enabled: enabled,
              })
            }
            onQuickPopoverOpenChange={setStagePopoverOpen}
            onOpenFullLightingStudio={() => setActiveTab('lighting')}
          />
        </motion.div>
      </GlassPanel>

      {activeTab === 'lighting' ? (
        <LightingStudioPanel
          lighting={workspace.lighting}
          accentHex={accent}
          onChange={handleLightingChange}
          onSelectSampleMedia={(media) => {
            void updateIslandMedia(media);
            if (media.has_session) {
              void setIslandMode('media');
            } else {
              void setIslandMode('compact');
            }
          }}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Appearance Mode Selector: MacBook Notch / iPhone Dynamic Island / Adaptive */}
          <GlassPanel variant="thin" className="space-y-3 p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-sky-400" />
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {t('dynamic-island:appearance.title')}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {t('dynamic-island:appearance.subtitle')}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {APPEARANCE_MODES.map((modeOption) => {
                const active = (cfg.appearance_mode ?? 'adaptive') === modeOption;
                return (
                  <button
                    key={modeOption}
                    type="button"
                    onClick={() =>
                      void updateIslandConfig({
                        ...cfg,
                        appearance_mode: modeOption,
                      })
                    }
                    className={`flex flex-col items-start gap-1.5 rounded-2xl border p-3.5 text-left transition ${
                      active
                        ? 'border-sky-400/60 bg-sky-400/15 text-white shadow-lg'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="text-xs font-semibold">
                        {t(`dynamic-island:appearance.modes.${modeOption}`)}
                      </span>
                      <span
                        className={`h-2 w-2 rounded-full ${
                          active ? 'bg-sky-400' : 'bg-white/20'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-400">
                      {t(`dynamic-island:appearance.modes.${modeOption}Desc`)}
                    </p>
                  </button>
                );
              })}
            </div>
          </GlassPanel>

          <GlassPanel variant="thin" className="space-y-4 p-5">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-white">
                {t('dynamic-island:placement.title')}
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="mb-1.5 block text-slate-400">
                  {t('dynamic-island:placement.targetDisplay')}
                </label>
                <select
                  value={cfg.monitor_index}
                  onChange={(e) =>
                    void updateIslandConfig({ ...cfg, monitor_index: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
                >
                  {displays.map((d) => (
                    <option key={d.index} value={d.index}>
                      {t('dynamic-island:placement.displayLabel', {
                        index: d.index + 1,
                        width: d.width,
                        height: d.height,
                      })}
                      {d.is_primary ? ` · ${t('dynamic-island:placement.primary')}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-slate-400">
                  {t('dynamic-island:placement.anchor')}
                </label>
                <select
                  value={cfg.anchor}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      anchor: e.target.value as IslandHorizontalAnchor,
                    })
                  }
                  className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
                >
                  <option value="center">{t('dynamic-island:placement.anchors.center')}</option>
                  <option value="left">{t('dynamic-island:placement.anchors.left')}</option>
                  <option value="right">{t('dynamic-island:placement.anchors.right')}</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-slate-400">
                  {t('dynamic-island:placement.material')}
                </label>
                <select
                  value={cfg.material}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      material: e.target.value as GlassMaterialVariant,
                    })
                  }
                  className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
                >
                  <option value="regular">Regular Glass</option>
                  <option value="thin">Thin Glass</option>
                  <option value="ultra-thin">Ultra Thin Glass</option>
                  <option value="thick">Thick Glass</option>
                  <option value="dark">Dark Glass</option>
                  <option value="light">Light Glass</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-slate-400">
                  {t('dynamic-island:placement.topOffset')}: {cfg.top_offset_px}px
                </label>
                <input
                  type="range"
                  min={4}
                  max={48}
                  value={cfg.top_offset_px}
                  onChange={(e) =>
                    void updateIslandConfig({ ...cfg, top_offset_px: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-sky-400"
                />
              </div>
            </div>

            <GlassToggle
              checked={cfg.system_hud_enabled}
              onChange={(checked) => void updateIslandConfig({ ...cfg, system_hud_enabled: checked })}
              label={t('dynamic-island:notch.hudTitle')}
              description={t('dynamic-island:notch.hudDesc')}
              accentHex={accent}
            />
            <GlassToggle
              checked={cfg.hide_windows_osd}
              onChange={(checked) => void updateIslandConfig({ ...cfg, hide_windows_osd: checked })}
              label={t('dynamic-island:notch.hideOsd')}
              description={t('dynamic-island:notch.hideOsdDesc')}
              accentHex={accent}
            />
            <GlassToggle
              checked={cfg.respect_fullscreen}
              onChange={(checked) => void updateIslandConfig({ ...cfg, respect_fullscreen: checked })}
              label={t('common:nav.dynamicIsland')}
              description={t('dynamic-island:notifications.defaultBody')}
              accentHex={accent}
            />
          </GlassPanel>

          {/* Interaction, Animation Speed & Custom Geometry */}
          <GlassPanel variant="thin" className="space-y-4 p-5">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-white">
                {t('dynamic-island:behavior.title')}
              </h2>
            </div>

            <GlassToggle
              checked={cfg.enable_hover_expansion !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, enable_hover_expansion: checked })
              }
              label={t('dynamic-island:behavior.hoverExpansion')}
              description={t('dynamic-island:behavior.hoverExpansionDesc')}
              accentHex={accent}
            />
            <GlassToggle
              checked={cfg.auto_activity_switching !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, auto_activity_switching: checked })
              }
              label={t('dynamic-island:behavior.autoActivitySwitching')}
              description={t('dynamic-island:behavior.autoActivitySwitchingDesc')}
              accentHex={accent}
            />

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">
                  {t('dynamic-island:behavior.hoverDelay')}: {cfg.hover_delay_ms ?? 320}ms
                </label>
                <input
                  type="range"
                  min={80}
                  max={1000}
                  step={20}
                  value={cfg.hover_delay_ms ?? 320}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      hover_delay_ms: Number(e.target.value),
                    })
                  }
                  className="w-full accent-sky-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-slate-400">
                  {t('dynamic-island:behavior.notificationDuration')}:{' '}
                  {cfg.notification_duration_ms ?? 4500}ms
                </label>
                <input
                  type="range"
                  min={1500}
                  max={10000}
                  step={250}
                  value={cfg.notification_duration_ms ?? 4500}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      notification_duration_ms: Number(e.target.value),
                    })
                  }
                  className="w-full accent-sky-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-slate-400">
                  {t('dynamic-island:behavior.animationSpeed')}:{' '}
                  {(cfg.animation_speed ?? 1).toFixed(2)}×
                </label>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={cfg.animation_speed ?? 1}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      animation_speed: Number(e.target.value),
                    })
                  }
                  className="w-full accent-sky-400"
                />
              </div>

              <div>
                <label className="mb-1 block text-slate-400">
                  {t('dynamic-island:behavior.defaultMediaPresentation')}
                </label>
                <select
                  value={cfg.default_media_presentation ?? 'compact_bar'}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      default_media_presentation: e.target.value as DefaultMediaPresentation,
                    })
                  }
                  className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-1.5 text-slate-100"
                >
                  {MEDIA_PRESENTATIONS.map((pres) => (
                    <option key={pres} value={pres}>
                      {t(`dynamic-island:behavior.presentations.${pres}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-t border-white/10 pt-3">
              <p className="mb-2 text-[11px] font-medium text-slate-300">
                {t('dynamic-island:behavior.geometryTitle')}
              </p>
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-slate-400">
                    {t('dynamic-island:behavior.idleWidth')}: {cfg.idle_width ?? 264}px
                  </label>
                  <input
                    type="range"
                    min={180}
                    max={360}
                    step={4}
                    value={cfg.idle_width ?? 264}
                    onChange={(e) =>
                      void updateIslandConfig({ ...cfg, idle_width: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">
                    {t('dynamic-island:behavior.idleHeight')}: {cfg.idle_height ?? 42}px
                  </label>
                  <input
                    type="range"
                    min={32}
                    max={58}
                    step={2}
                    value={cfg.idle_height ?? 42}
                    onChange={(e) =>
                      void updateIslandConfig({ ...cfg, idle_height: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">
                    {t('dynamic-island:behavior.expandedWidth')}: {cfg.expanded_width ?? 476}px
                  </label>
                  <input
                    type="range"
                    min={380}
                    max={560}
                    step={4}
                    value={cfg.expanded_width ?? 476}
                    onChange={(e) =>
                      void updateIslandConfig({
                        ...cfg,
                        expanded_width: Number(e.target.value),
                      })
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">
                    {t('dynamic-island:behavior.expandedHeight')}: {cfg.expanded_height ?? 316}px
                  </label>
                  <input
                    type="range"
                    min={240}
                    max={400}
                    step={4}
                    value={cfg.expanded_height ?? 316}
                    onChange={(e) =>
                      void updateIslandConfig({
                        ...cfg,
                        expanded_height: Number(e.target.value),
                      })
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-400">
                    {t('dynamic-island:behavior.cornerRadius')}: {cfg.corner_radius ?? 30}px
                  </label>
                  <input
                    type="range"
                    min={16}
                    max={40}
                    step={2}
                    value={cfg.corner_radius ?? 30}
                    onChange={(e) =>
                      void updateIslandConfig({ ...cfg, corner_radius: Number(e.target.value) })
                    }
                    className="w-full accent-sky-400"
                  />
                </div>
              </div>
            </div>
          </GlassPanel>

          <IslandGlassMaterialPanel
            config={cfg}
            onChange={(next) => void updateIslandConfig(next)}
          />

          <EntranceAnimationPanel
            config={cfg}
            lighting={workspace.lighting}
            state={islandState}
            onChange={(next) => void updateIslandConfig(next)}
            onPreview={(preset) => setEntranceReplay((p) => ({ nonce: p.nonce + 1, preset }))}
          />

          <GlassPanel variant="thin" className="space-y-4 p-5 lg:col-span-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-white">
                {t('dynamic-island:notifications.pushTitle')}
              </h2>
            </div>

            <div className="space-y-3 text-xs">
              <input
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder={t('dynamic-island:notifications.defaultTitle')}
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              />
              <input
                value={notifBody}
                onChange={(e) => setNotifBody(e.target.value)}
                placeholder={t('dynamic-island:notifications.defaultBody')}
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              />
              <div className="flex justify-end pt-1">
                <GlassButton
                  variant="primary"
                  accentHex={accent}
                  onClick={() => void pushIslandNotification(notifTitle, notifBody)}
                >
                  {t('dynamic-island:notifications.sendTest')}
                </GlassButton>
              </div>
            </div>
          </GlassPanel>
        </div>
      )}
    </div>
  );
}
