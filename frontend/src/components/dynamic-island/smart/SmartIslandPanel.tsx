import { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, LocateFixed, Plus, ScanSearch, Trash2 } from 'lucide-react';
import { useI18n } from '../../../localization';
import { isTauriRuntime, tauriClient } from '../../../services/tauriClient';
import type {
  DynamicIslandConfig,
  IslandSmartPositioning,
  SmartAppKind,
  SmartAppProfile,
  SmartCollisionFallback,
  SmartFullscreenBehavior,
  SmartIslandDiagnostics,
  SmartIslandStatus,
  SmartProtectedRegion,
  SmartRect,
  SmartSensitivity,
} from '../../../types/liquidGlass';
import {
  StudioButton,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../../studio/StudioPrimitives';
import { normalizeSmartPositioning, parseProcessList } from './smartSettings';
import { getIslandTheme } from '../islandThemes';

const KINDS: SmartAppKind[] = ['browser', 'ide', 'design', 'music_player', 'video_player', 'game', 'generic'];
const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

interface SmartIslandPanelProps {
  config: DynamicIslandConfig;
  onChange: (next: DynamicIslandConfig) => void;
}

/** Settings for Smart Island positioning (persisted in `DynamicIslandConfig.smart_positioning`). */
export function SmartIslandPanel({ config, onChange }: SmartIslandPanelProps) {
  const { t } = useI18n();
  const smart = normalizeSmartPositioning(config.smart_positioning);
  const set = (patch: Partial<IslandSmartPositioning>) =>
    onChange({ ...config, smart_positioning: { ...smart, ...patch } });
  const setProfile = (id: string, patch: Partial<SmartAppProfile>) =>
    set({ app_profiles: smart.app_profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const setRegion = (id: string, patch: Partial<SmartProtectedRegion>) =>
    set({ protected_regions: smart.protected_regions.map((r) => (r.id === id ? { ...r, ...patch } : r)) });

  const status = useSmartStatus(smart.enabled);
  const off = !smart.enabled;

  const [justRecentered, setJustRecentered] = useState(false);
  const recenterTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (recenterTimerRef.current !== null) window.clearTimeout(recenterTimerRef.current);
    },
    []
  );
  const handleRecenterNow = () => {
    void tauriClient.recenterSmartIsland();
    setJustRecentered(true);
    if (recenterTimerRef.current !== null) window.clearTimeout(recenterTimerRef.current);
    recenterTimerRef.current = window.setTimeout(() => {
      recenterTimerRef.current = null;
      setJustRecentered(false);
    }, 1500);
  };
  const [scenario, setScenario] = useState<'clear' | 'collision' | 'fullscreen'>('collision');
  const activeTheme = getIslandTheme(config.theme_id);
  const previewPillBg =
    activeTheme.surfaceStyle === 'matte' && activeTheme.solidColor
      ? `rgb(${activeTheme.solidColor.join(',')})`
      : activeTheme.polarity === 'light'
      ? 'rgba(248, 250, 252, 0.9)'
      : 'rgba(15, 23, 42, 0.92)';

  const simulatedOutcome = (() => {
    if (!smart.enabled) return { position: 'default' as const, reasonKey: 'reason_disabled' };
    if (scenario === 'clear') return { position: 'default' as const, reasonKey: 'reason_no_collision' };
    if (scenario === 'fullscreen') {
      if (smart.fullscreen_behavior === 'auto_hide') {
        return { position: 'hidden' as const, reasonKey: 'reason_fullscreen_video' };
      }
      if (smart.fullscreen_behavior === 'compact') {
        return { position: 'compact' as const, reasonKey: 'reason_fullscreen_compact' };
      }
      return { position: 'default' as const, reasonKey: 'reason_fullscreen_keep' };
    }
    if (!smart.occlusion_awareness) {
      return { position: 'default' as const, reasonKey: 'reason_occlusion_off' };
    }
    if (smart.collision_fallback === 'auto_hide') {
      return { position: 'hidden' as const, reasonKey: 'reason_collision' };
    }
    if (smart.collision_fallback === 'compact') {
      return { position: 'compact' as const, reasonKey: 'reason_collision' };
    }
    if (smart.allow_left) return { position: 'left' as const, reasonKey: 'reason_collision' };
    if (smart.allow_right) return { position: 'right' as const, reasonKey: 'reason_collision' };
    return { position: 'compact' as const, reasonKey: 'reason_collision' };
  })();

  const livePos = status?.visibility === 'auto_hidden' ? 'hidden' : (status?.position ?? 'default');
  const liveOffCenter = livePos === 'left' || livePos === 'right' || livePos === 'compact';

  return (
    <div className="space-y-5">
      {/* Magnetic Live Screen Horizon Dock — ALWAYS visible so Recenter is effortless to spot & use */}
      <StudioSection
        title={t('dynamic-island:smart.magneticTitle')}
        description={t('dynamic-island:smart.magneticDesc')}
        right={
          <div className="flex items-center gap-2">
            {status && <StatusChip status={status} />}
            <motion.button
              type="button"
              data-smart-recenter-hero
              disabled={!config.overlay_window_open}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.94 }}
              onClick={handleRecenterNow}
              title={t('dynamic-island:smart.recenterHint')}
              className={`relative inline-flex items-center gap-1.5 overflow-hidden rounded-full border px-3.5 py-1.5 text-[11.5px] font-semibold shadow-lg transition disabled:cursor-not-allowed disabled:opacity-45 ${
                justRecentered
                  ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-100'
                  : liveOffCenter
                  ? 'border-sky-300/70 bg-sky-500/30 text-white ring-2 ring-sky-400/30'
                  : 'border-white/25 bg-white/12 text-white hover:border-sky-400/60 hover:bg-sky-500/22'
              }`}
            >
              {justRecentered ? (
                <Check size={14} className="text-emerald-300" aria-hidden />
              ) : (
                <LocateFixed size={14} className={liveOffCenter ? 'animate-pulse text-sky-300' : 'text-sky-300'} aria-hidden />
              )}
              <span>
                {justRecentered ? t('dynamic-island:smart.recenteredToast') : t('dynamic-island:smart.recenter')}
              </span>
            </motion.button>
          </div>
        }
      >
        <div className="space-y-2.5">
          {/* Top-of-monitor magnetic horizon track */}
          <div className="relative flex h-16 items-center overflow-hidden rounded-xl border border-white/12 bg-gradient-to-b from-slate-950 via-[#090B12] to-slate-950 px-4">
            {/* Subtle center magnetic reticle */}
            <div
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-1.5 bottom-1.5 w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-sky-400/50 to-transparent"
            />
            <div
              aria-hidden
              className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-all duration-300 ${
                liveOffCenter || justRecentered
                  ? 'h-10 w-28 border-sky-400/45 bg-sky-500/10'
                  : 'h-9 w-24 border-white/10 bg-white/[0.03]'
              }`}
            />
            {/* Tick marks Left / Center / Right */}
            <div className="pointer-events-none absolute inset-x-4 bottom-1.5 flex items-center justify-between text-[9px] font-medium uppercase tracking-wider text-white/35">
              <span>{t('dynamic-island:smart.pos_left')}</span>
              <span className={livePos === 'default' ? 'text-sky-300/80' : ''}>
                {t('dynamic-island:smart.pos_default')}
              </span>
              <span>{t('dynamic-island:smart.pos_right')}</span>
            </div>

            {/* Live island indicator gliding to actual position */}
            {livePos !== 'hidden' ? (
              <motion.div
                layout
                animate={{
                  left:
                    livePos === 'left'
                      ? '16%'
                      : livePos === 'right'
                      ? '84%'
                      : '50%',
                  width: livePos === 'compact' ? 84 : 132,
                }}
                transition={{ type: 'spring', stiffness: 320, damping: 28 }}
                style={{
                  transform: 'translateX(-50%)',
                  background: previewPillBg,
                }}
                className={`absolute top-2.5 flex h-7 items-center justify-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold shadow-md ${
                  activeTheme.polarity === 'light'
                    ? 'border-white/60 text-slate-900'
                    : 'border-white/30 text-white'
                }`}
              >
                {livePos === 'left' && <ArrowRight className="h-3 w-3 text-sky-400" />}
                <span className="truncate">
                  {status ? t(`dynamic-island:smart.pos_${livePos}`) : t('dynamic-island:smart.pos_default')}
                </span>
                {livePos === 'right' && <ArrowLeft className="h-3 w-3 text-sky-400" />}
              </motion.div>
            ) : (
              <span className="mx-auto mb-3 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-0.5 text-[10.5px] font-medium text-amber-200">
                {t('dynamic-island:smart.vis_auto_hidden')}
              </span>
            )}
          </div>
          {status && (
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>{t(`dynamic-island:smart.reason_${status.reason}`)}</span>
              {liveOffCenter && (
                <button
                  type="button"
                  onClick={handleRecenterNow}
                  className="font-medium text-sky-300 hover:underline"
                >
                  {t('dynamic-island:smart.recenter')} →
                </button>
              )}
            </div>
          )}
        </div>
      </StudioSection>

      <StudioSection
        title={t('dynamic-island:smart.previewTitle')}
        description={t('dynamic-island:smart.previewDesc')}
        right={
          <div className="flex flex-wrap gap-1.5">
            {(['clear', 'collision', 'fullscreen'] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setScenario(id)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                  scenario === id
                    ? 'border-white bg-white text-[#090909]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                {t(`dynamic-island:smart.scenarios.${id}`)}
              </button>
            ))}
          </div>
        }
      >
        <div className="space-y-2">
          <div className="relative h-28 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[#09090B]">
            {/* Simulated Desktop / App Window */}
            {scenario !== 'fullscreen' ? (
              <div className="absolute inset-x-4 bottom-0 top-2 rounded-t-md border border-white/15 bg-zinc-900/90">
                {scenario === 'collision' && (
                  <div className="mx-auto mt-1 flex h-6 w-48 items-center justify-center rounded border border-amber-400/50 bg-amber-500/15 px-2 text-[9.5px] font-medium text-amber-200">
                    {t('dynamic-island:smart.simulatedToolbar')}
                  </div>
                )}
              </div>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-indigo-950/90 via-slate-900 to-zinc-950 text-[11px] font-medium text-white/60">
                {t('dynamic-island:smart.reason_fullscreen_video')}
              </div>
            )}

            {/* Simulated Island Position */}
            {simulatedOutcome.position !== 'hidden' && (
              <div
                className={`absolute transition-all duration-300 ${
                  config.appearance_mode === 'notch' ? 'top-0 rounded-b-lg' : 'top-1.5 rounded-full'
                } border border-white/25 px-2.5 py-1 text-[10px] font-medium ${
                  activeTheme.polarity === 'light' ? 'text-slate-900' : 'text-white'
                }`}
                style={{
                  background: previewPillBg,
                  left:
                    simulatedOutcome.position === 'left'
                      ? '18%'
                      : simulatedOutcome.position === 'right'
                      ? '82%'
                      : '50%',
                  transform: 'translateX(-50%)',
                  width: simulatedOutcome.position === 'compact' ? '82px' : '128px',
                  textAlign: 'center',
                }}
              >
                {simulatedOutcome.position === 'compact' ? '11:52' : 'Studio · Live'}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
            <span>
              {t(`dynamic-island:smart.${simulatedOutcome.reasonKey}`)}
            </span>
            <span className="font-mono text-[10.5px] text-white">
              {simulatedOutcome.position === 'hidden'
                ? t('dynamic-island:smart.vis_auto_hidden')
                : t(
                    `dynamic-island:smart.pos_${
                      simulatedOutcome.position === 'default'
                        ? 'default'
                        : simulatedOutcome.position
                    }`
                  )}
            </span>
          </div>
        </div>
      </StudioSection>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection
          title={t('dynamic-island:smart.title')}
          description={t('dynamic-island:smart.description')}
          right={
            <div className="flex items-center gap-2">
              {status && <StatusChip status={status} />}
              <StudioButton
                size="sm"
                variant="secondary"
                data-smart-recenter
                title={t('dynamic-island:smart.recenterHint')}
                onClick={handleRecenterNow}
              >
                <LocateFixed size={13} className="mr-1 inline text-sky-300" aria-hidden />
                {justRecentered ? t('dynamic-island:smart.recenteredToast') : t('dynamic-island:smart.recenter')}
              </StudioButton>
            </div>
          }
        >
          <div>
            <StudioToggle
              checked={smart.enabled}
              onChange={(enabled) => set({ enabled })}
              label={t('dynamic-island:smart.enabled')}
              description={t('dynamic-island:smart.enabledDesc')}
            />
            <StudioToggle
              disabled={off}
              checked={smart.occlusion_awareness}
              onChange={(occlusion_awareness) => set({ occlusion_awareness })}
              label={t('dynamic-island:smart.occlusion')}
              description={t('dynamic-island:smart.occlusionDesc')}
            />
            <StudioToggle
              disabled={off || !smart.occlusion_awareness}
              checked={smart.use_ui_automation}
              onChange={(use_ui_automation) => set({ use_ui_automation })}
              label={t('dynamic-island:smart.uia')}
              description={t('dynamic-island:smart.uiaDesc')}
            />
          </div>
        </StudioSection>

        <StudioSection
          title={t('dynamic-island:smart.fullscreenTitle')}
          description={t('dynamic-island:smart.fullscreenDesc')}
        >
          <div className="space-y-3">
            <Field label={t('dynamic-island:smart.fullscreenBehavior')}>
              <StudioSelect
                disabled={off}
                value={smart.fullscreen_behavior}
                onChange={(e) => set({ fullscreen_behavior: e.target.value as SmartFullscreenBehavior })}
              >
                <option value="auto_hide">{t('dynamic-island:smart.fs_auto_hide')}</option>
                <option value="compact">{t('dynamic-island:smart.fs_compact')}</option>
                <option value="keep">{t('dynamic-island:smart.fs_keep')}</option>
              </StudioSelect>
            </Field>
            <StudioToggle
              disabled={off || smart.fullscreen_behavior !== 'auto_hide'}
              checked={smart.reveal_on_top_edge}
              onChange={(reveal_on_top_edge) => set({ reveal_on_top_edge })}
              label={t('dynamic-island:smart.revealTopEdge')}
              description={t('dynamic-island:smart.revealTopEdgeDesc')}
            />
          </div>
        </StudioSection>

        <StudioSection
          title={t('dynamic-island:smart.positioningTitle')}
          description={t('dynamic-island:smart.positioningDesc')}
        >
          <div className="space-y-3">
            <Field label={t('dynamic-island:smart.collisionFallback')}>
              <StudioSelect
                disabled={off || !smart.occlusion_awareness}
                value={smart.collision_fallback}
                onChange={(e) => set({ collision_fallback: e.target.value as SmartCollisionFallback })}
              >
                <option value="reposition">{t('dynamic-island:smart.fb_reposition')}</option>
                <option value="compact">{t('dynamic-island:smart.fb_compact')}</option>
                <option value="auto_hide">{t('dynamic-island:smart.fb_auto_hide')}</option>
              </StudioSelect>
            </Field>
            <div>
              <StudioToggle
                disabled={off}
                checked={smart.prefer_center}
                onChange={(prefer_center) => set({ prefer_center })}
                label={t('dynamic-island:smart.preferCenter')}
                description={t('dynamic-island:smart.preferCenterDesc')}
              />
              <StudioToggle
                disabled={off || smart.collision_fallback !== 'reposition'}
                checked={smart.allow_left}
                onChange={(allow_left) => set({ allow_left })}
                label={t('dynamic-island:smart.allowLeft')}
              />
              <StudioToggle
                disabled={off || smart.collision_fallback !== 'reposition'}
                checked={smart.allow_right}
                onChange={(allow_right) => set({ allow_right })}
                label={t('dynamic-island:smart.allowRight')}
              />
            </div>
            <StudioSlider
              disabled={off}
              label={t('dynamic-island:smart.safeSpacing')}
              valueLabel={`${smart.safe_spacing_dip} px`}
              min={0}
              max={32}
              step={1}
              value={smart.safe_spacing_dip}
              onChange={(safe_spacing_dip) => set({ safe_spacing_dip })}
            />
          </div>
        </StudioSection>

        <StudioSection
          title={t('dynamic-island:smart.advancedTitle')}
          description={t('dynamic-island:smart.advancedDesc')}
        >
          <div className="space-y-3">
            <Field label={t('dynamic-island:smart.sensitivity')}>
              <StudioSelect
                disabled={off}
                value={smart.sensitivity}
                onChange={(e) => set({ sensitivity: e.target.value as SmartSensitivity })}
              >
                <option value="low">{t('dynamic-island:smart.sens_low')}</option>
                <option value="medium">{t('dynamic-island:smart.sens_medium')}</option>
                <option value="high">{t('dynamic-island:smart.sens_high')}</option>
              </StudioSelect>
            </Field>
            <StudioSlider
              disabled={off}
              label={t('dynamic-island:smart.debounce')}
              valueLabel={`${smart.debounce_ms} ms`}
              min={80}
              max={1500}
              step={20}
              value={smart.debounce_ms}
              onChange={(debounce_ms) => set({ debounce_ms })}
            />
            <StudioSlider
              disabled={off}
              label={t('dynamic-island:smart.restoreDelay')}
              valueLabel={`${smart.restore_delay_ms} ms`}
              min={0}
              max={4000}
              step={50}
              value={smart.restore_delay_ms}
              onChange={(restore_delay_ms) => set({ restore_delay_ms })}
            />
            <StudioToggle
              disabled={off}
              checked={smart.debug_diagnostics}
              onChange={(debug_diagnostics) => set({ debug_diagnostics })}
              label={t('dynamic-island:smart.debug')}
              description={t('dynamic-island:smart.debugDesc')}
            />
          </div>
        </StudioSection>
      </div>

      {smart.debug_diagnostics && smart.enabled && <DiagnosticsSection status={status} />}

      <StudioSection
        title={t('dynamic-island:smart.profilesTitle')}
        description={t('dynamic-island:smart.profilesDesc')}
        right={
          <StudioButton
            size="sm"
            variant="secondary"
            disabled={off}
            onClick={() =>
              set({
                app_profiles: [
                  ...smart.app_profiles,
                  {
                    id: newId('custom'),
                    name: t('dynamic-island:smart.newProfile'),
                    kind: 'generic',
                    process_names: [],
                    enabled: true,
                    builtin: false,
                    fullscreen_behavior: null,
                    collision_fallback: null,
                  },
                ],
              })
            }
          >
            <Plus size={13} className="mr-1 inline" aria-hidden />
            {t('dynamic-island:smart.addProfile')}
          </StudioButton>
        }
      >
        <div className="divide-y divide-[var(--border-subtle)]" data-smart-profiles>
          {smart.app_profiles.map((p) => (
            <ProfileRow
              key={p.id}
              profile={p}
              disabled={off}
              onChange={(patch) => setProfile(p.id, patch)}
              onRemove={() => set({ app_profiles: smart.app_profiles.filter((x) => x.id !== p.id) })}
            />
          ))}
        </div>
      </StudioSection>

      <StudioSection
        title={t('dynamic-island:smart.regionsTitle')}
        description={t('dynamic-island:smart.regionsDesc')}
        right={
          <StudioButton
            size="sm"
            variant="secondary"
            disabled={off}
            onClick={() =>
              set({
                protected_regions: [
                  ...smart.protected_regions,
                  {
                    id: newId('region'),
                    label: t('dynamic-island:smart.newRegion'),
                    process_name: null,
                    x_start: 0.4,
                    x_end: 0.6,
                    height_dip: 48,
                    enabled: true,
                  },
                ],
              })
            }
          >
            <Plus size={13} className="mr-1 inline" aria-hidden />
            {t('dynamic-island:smart.addRegion')}
          </StudioButton>
        }
      >
        {smart.protected_regions.length === 0 ? (
          <p className="text-[11px] text-[var(--text-muted)]">{t('dynamic-island:smart.noRegions')}</p>
        ) : (
          <div className="space-y-4">
            {smart.protected_regions.map((r) => (
              <RegionRow
                key={r.id}
                region={r}
                disabled={off}
                onChange={(patch) => setRegion(r.id, patch)}
                onRemove={() =>
                  set({ protected_regions: smart.protected_regions.filter((x) => x.id !== r.id) })
                }
              />
            ))}
          </div>
        )}
      </StudioSection>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] text-[var(--text-secondary)]">{label}</label>
      {children}
    </div>
  );
}

/** Live placement: event-driven when diagnostics are on, otherwise a light status poll. */
function useSmartStatus(enabled: boolean): SmartIslandStatus | null {
  const [status, setStatus] = useState<SmartIslandStatus | null>(null);
  useEffect(() => {
    if (!enabled || !isTauriRuntime()) {
      setStatus(null);
      return;
    }
    let alive = true;
    const refresh = () =>
      void tauriClient.getSmartIslandStatus().then((s) => {
        if (alive) setStatus(s);
      });
    refresh();
    const id = window.setInterval(refresh, 1500);
    let unlisten: (() => void) | undefined;
    void listen<SmartIslandDiagnostics>('smart-island:diagnostics', (e) => {
      const d = e.payload;
      setStatus({
        position: d.applied.placement.position,
        visibility: d.applied.placement.visibility,
        reason: d.applied.reason,
        diagnostics: d,
      });
    }).then((fn) => {
      if (alive) unlisten = fn;
      else fn();
    });
    return () => {
      alive = false;
      window.clearInterval(id);
      unlisten?.();
    };
  }, [enabled]);
  return status;
}

function StatusChip({ status }: { status: SmartIslandStatus }) {
  const { t } = useI18n();
  const hidden = status.visibility === 'auto_hidden';
  return (
    <span
      data-smart-status
      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
        hidden ? 'border-amber-400/40 text-amber-200' : 'border-emerald-400/40 text-emerald-200'
      }`}
      title={t(`dynamic-island:smart.reason_${status.reason}`)}
    >
      {hidden ? t('dynamic-island:smart.vis_auto_hidden') : t(`dynamic-island:smart.pos_${status.position}`)}
    </span>
  );
}

function ProfileRow({
  profile,
  disabled,
  onChange,
  onRemove,
}: {
  profile: SmartAppProfile;
  disabled: boolean;
  onChange: (patch: Partial<SmartAppProfile>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const [processText, setProcessText] = useState(profile.process_names.join(', '));
  useEffect(() => setProcessText(profile.process_names.join(', ')), [profile.process_names]);
  return (
    <div className="grid grid-cols-1 items-start gap-2 py-3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-start gap-2">
        <input
          type="checkbox"
          className="mt-1.5"
          checked={profile.enabled}
          disabled={disabled}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          aria-label={t('dynamic-island:smart.profileEnabled')}
        />
        <div className="min-w-0 flex-1">
          {profile.builtin ? (
            <div className="truncate text-xs font-medium text-white">{profile.name}</div>
          ) : (
            <input
              value={profile.name}
              disabled={disabled}
              onChange={(e) => onChange({ name: e.target.value })}
              className="h-7 w-full rounded-md border border-[var(--border-default)] bg-[var(--surface-2)] px-2 text-xs text-white outline-none"
            />
          )}
          {profile.builtin ? (
            <div className="text-[10px] text-[var(--text-muted)]">
              {t(`dynamic-island:smart.kind_${profile.kind}`)}
            </div>
          ) : (
            <StudioSelect
              disabled={disabled}
              value={profile.kind}
              onChange={(e) => onChange({ kind: e.target.value as SmartAppKind })}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`dynamic-island:smart.kind_${k}`)}
                </option>
              ))}
            </StudioSelect>
          )}
        </div>
      </div>
      <input
        value={processText}
        disabled={disabled}
        placeholder="app.exe, other.exe"
        onChange={(e) => setProcessText(e.target.value)}
        onBlur={() => onChange({ process_names: parseProcessList(processText) })}
        className="h-7 w-full rounded-md border border-[var(--border-default)] bg-[var(--surface-2)] px-2 text-[11px] text-white outline-none"
        aria-label={t('dynamic-island:smart.processes')}
      />
      <StudioSelect
        disabled={disabled}
        value={profile.fullscreen_behavior ?? ''}
        onChange={(e) =>
          onChange({ fullscreen_behavior: (e.target.value || null) as SmartFullscreenBehavior | null })
        }
        aria-label={t('dynamic-island:smart.fullscreenBehavior')}
      >
        <option value="">{t('dynamic-island:smart.inheritFullscreen')}</option>
        <option value="auto_hide">{t('dynamic-island:smart.fs_auto_hide')}</option>
        <option value="compact">{t('dynamic-island:smart.fs_compact')}</option>
        <option value="keep">{t('dynamic-island:smart.fs_keep')}</option>
      </StudioSelect>
      <StudioSelect
        disabled={disabled}
        value={profile.collision_fallback ?? ''}
        onChange={(e) =>
          onChange({ collision_fallback: (e.target.value || null) as SmartCollisionFallback | null })
        }
        aria-label={t('dynamic-island:smart.collisionFallback')}
      >
        <option value="">{t('dynamic-island:smart.inheritCollision')}</option>
        <option value="reposition">{t('dynamic-island:smart.fb_reposition')}</option>
        <option value="compact">{t('dynamic-island:smart.fb_compact')}</option>
        <option value="auto_hide">{t('dynamic-island:smart.fb_auto_hide')}</option>
      </StudioSelect>
      {profile.builtin ? (
        <span className="w-7" />
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={onRemove}
          className="grid h-7 w-7 place-items-center rounded-md text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
          aria-label={t('dynamic-island:smart.remove')}
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

function RegionRow({
  region,
  disabled,
  onChange,
  onRemove,
}: {
  region: SmartProtectedRegion;
  disabled: boolean;
  onChange: (patch: Partial<SmartProtectedRegion>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const [proc, setProc] = useState(region.process_name ?? '');
  const start = Math.round(Math.min(region.x_start, region.x_end) * 100);
  const end = Math.round(Math.max(region.x_start, region.x_end) * 100);
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] p-3">
      <div className="mb-2 flex items-center gap-2">
        <input
          type="checkbox"
          checked={region.enabled}
          disabled={disabled}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          aria-label={t('dynamic-island:smart.profileEnabled')}
        />
        <input
          value={region.label}
          disabled={disabled}
          onChange={(e) => onChange({ label: e.target.value })}
          className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-2)] px-2 text-xs text-white outline-none"
        />
        <input
          value={proc}
          disabled={disabled}
          placeholder={t('dynamic-island:smart.allApps')}
          onChange={(e) => setProc(e.target.value)}
          onBlur={() => onChange({ process_name: parseProcessList(proc)[0] ?? null })}
          className="h-7 w-36 rounded-md border border-[var(--border-default)] bg-[var(--surface-2)] px-2 text-[11px] text-white outline-none"
          aria-label={t('dynamic-island:smart.regionProcess')}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={onRemove}
          className="grid h-7 w-7 place-items-center rounded-md text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
          aria-label={t('dynamic-island:smart.remove')}
        >
          <Trash2 size={13} />
        </button>
      </div>
      <div className="relative mb-3 h-6 overflow-hidden rounded-md bg-white/5" aria-hidden>
        <div className="absolute inset-x-0 top-0 h-[3px] bg-white/10" />
        <div
          className="absolute top-0 rounded-b-md bg-rose-400/40"
          style={{
            left: `${start}%`,
            width: `${Math.max(1, end - start)}%`,
            height: `${Math.min(100, region.height_dip / 1.2)}%`,
          }}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StudioSlider
          disabled={disabled}
          label={t('dynamic-island:smart.regionStart')}
          valueLabel={`${start}%`}
          min={0}
          max={100}
          value={start}
          onChange={(v) => onChange({ x_start: v / 100 })}
        />
        <StudioSlider
          disabled={disabled}
          label={t('dynamic-island:smart.regionEnd')}
          valueLabel={`${end}%`}
          min={0}
          max={100}
          value={end}
          onChange={(v) => onChange({ x_end: v / 100 })}
        />
        <StudioSlider
          disabled={disabled}
          label={t('dynamic-island:smart.regionHeight')}
          valueLabel={`${region.height_dip} px`}
          min={8}
          max={160}
          step={2}
          value={region.height_dip}
          onChange={(height_dip) => onChange({ height_dip })}
        />
      </div>
    </div>
  );
}

const SOURCE_COLOR: Record<string, string> = {
  ui_automation: '#38bdf8',
  profile: '#a78bfa',
  generic: '#94a3b8',
  manual: '#fb7185',
};

function DiagnosticsSection({ status }: { status: SmartIslandStatus | null }) {
  const { t } = useI18n();
  const d = status?.diagnostics ?? null;
  return (
    <StudioSection
      title={t('dynamic-island:smart.diagnosticsTitle')}
      description={t('dynamic-island:smart.diagnosticsDesc')}
      right={<ScanSearch size={15} className="text-[var(--text-muted)]" aria-hidden />}
    >
      {!d ? (
        <p className="text-[11px] text-[var(--text-muted)]">{t('dynamic-island:smart.diagnosticsWaiting')}</p>
      ) : (
        <div className="space-y-4" data-smart-diagnostics>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px] lg:grid-cols-[auto_1fr_auto_1fr]">
            <Diag k="Foreground App" v={d.foreground_app || '—'} />
            <Diag k="Window" v={d.window_title || d.window_class_name || '—'} />
            <Diag k="State" v={d.window_state ?? '—'} />
            <Diag k="Profile" v={`${d.profile ?? 'generic'} (${d.app_kind ?? 'generic'})`} />
            <Diag k="Regions" v={`${d.regions.length} · ${d.region_source}`} />
            <Diag
              k="UI Automation"
              v={
                d.uia
                  ? `${d.uia.elements} el · ${d.uia.nodes} nodes · ${d.uia.elapsed_ms} ms${d.uia.cached ? ' · cached' : ''}${d.uia.truncated ? ' · truncated' : ''}`
                  : '—'
              }
            />
            <Diag k="Collision" v={collisionSummary(d)} />
            <Diag
              k="Decision"
              v={`${d.applied.placement.visibility === 'auto_hidden' ? 'AUTO_HIDE' : d.applied.placement.position.toUpperCase()} · ${d.applied.reason}`}
            />
            {d.raw && <Diag k="Raw" v={`${d.raw.placement.position} · ${d.raw.reason}`} />}
            {d.held && <Diag k="Held" v={d.held} />}
            <Diag k="DPI / scale" v={`${d.foreground_dpi} / ${d.island_scale.toFixed(2)}`} />
            <Diag k="Evaluated" v={`${d.evaluated_at} · ${d.eval_ms.toFixed(1)} ms`} />
          </dl>
          <DiagnosticsMap d={d} />
        </div>
      )}
    </StudioSection>
  );
}

function collisionSummary(d: SmartIslandDiagnostics): string {
  const def = d.candidates[0];
  if (!def) return '—';
  const th = d.thresholds ? ` (enter ${d.thresholds.enter.toFixed(2)})` : '';
  return `${Math.round(def.score.obstructed * 100)}% obstructed · score ${def.score.score.toFixed(2)}${th}${def.score.worst ? ` · ${def.score.worst}` : ''}`;
}

function Diag({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-[var(--text-muted)]">{k}</dt>
      <dd className="truncate text-white/90" title={v}>
        {v}
      </dd>
    </>
  );
}

/** Top band of the island's monitor: regions by source, candidate placements by score. */
function DiagnosticsMap({ d }: { d: SmartIslandDiagnostics }) {
  const view = useMemo(() => {
    const mon = d.island_monitor;
    if (!mon) return null;
    const bandBottom = Math.max(d.band?.bottom ?? mon.top + 120, mon.top + 80);
    return { x: mon.left, y: mon.top, w: mon.right - mon.left, h: bandBottom + 24 - mon.top };
  }, [d.island_monitor, d.band]);
  if (!view) return null;
  const r = (rect: SmartRect) => ({
    x: rect.left,
    y: rect.top,
    width: Math.max(1, rect.right - rect.left),
    height: Math.max(1, rect.bottom - rect.top),
  });
  const applied = d.applied.placement;
  const enter = d.thresholds?.enter ?? 0.3;
  return (
    <svg
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      preserveAspectRatio="xMidYMin meet"
      className="h-auto w-full rounded-lg border border-[var(--border-subtle)] bg-black/30"
      role="img"
      aria-label="Smart Island diagnostics map"
    >
      {d.frame && (
        <rect {...r(d.frame)} fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.25)" strokeWidth={2} />
      )}
      {d.band && (
        <rect
          {...r(d.band)}
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeDasharray="8 6"
          strokeWidth={2}
        />
      )}
      {d.regions.map((reg, i) => (
        <rect
          key={i}
          {...r(reg.rect)}
          fill={SOURCE_COLOR[reg.source] ?? '#94a3b8'}
          fillOpacity={0.18 + reg.importance * 0.3}
          stroke={SOURCE_COLOR[reg.source] ?? '#94a3b8'}
          strokeWidth={1.5}
        >
          <title>{`${reg.label} · ${reg.source} · importance ${reg.importance.toFixed(2)}`}</title>
        </rect>
      ))}
      {d.candidates.map((c, i) => {
        const p = c.candidate.placement;
        const isApplied =
          applied.visibility === 'visible' &&
          p.position === applied.position &&
          p.center_frac === applied.center_frac;
        const color = c.score.score >= enter ? '#f43f5e' : c.score.score > 0 ? '#f59e0b' : '#10b981';
        return (
          <rect
            key={i}
            {...r(c.candidate.rect)}
            rx={10}
            fill={isApplied ? color : 'none'}
            fillOpacity={isApplied ? 0.35 : 0}
            stroke={color}
            strokeWidth={isApplied ? 4 : 2}
            strokeDasharray={isApplied ? undefined : '6 4'}
          >
            <title>{`${p.position}${p.center_frac !== null ? ` @${Math.round(p.center_frac * 100)}%` : ''} · score ${c.score.score.toFixed(2)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}
