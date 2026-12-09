import { ChevronsUp, Palette, Pin } from 'lucide-react';
import { NAV_ITEMS } from './notch/NotchIconNavBar';
import { NOTCH_HUB_PAGES } from './notch/NotchChrome';
import { normalizePageDock } from './notch/IslandPageDock';
import { useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';
import { ENTRANCE_PRESET_IDS } from '../../animations/entrance/entrance-presets';
import type {
  DynamicIslandConfig,
  IslandPageDockSettings,
  IslandPinnedMediaSettings,
  IslandTemporaryDismissSettings,
  IslandTimerActivitySettings,
} from '../../types/liquidGlass';
import {
  MEDIA_PROVIDER_LABEL,
  normalizePinnedMedia,
  normalizeTimerActivity,
  type MediaProvider,
} from './activity/islandActivityCoordinator';
import { StudioButton, StudioSection, StudioSelect, StudioSlider, StudioToggle } from '../studio/StudioPrimitives';

const DEFAULT_DISMISS: IslandTemporaryDismissSettings = {
  enabled: true,
  duration_ms: 15_000,
  restore_preset: 'gravity_pull',
};

export function normalizeTemporaryDismiss(v?: Partial<IslandTemporaryDismissSettings> | null): IslandTemporaryDismissSettings {
  const s = { ...DEFAULT_DISMISS, ...(v ?? {}) };
  return { ...s, duration_ms: Math.min(600_000, Math.max(1_000, Number(s.duration_ms) || DEFAULT_DISMISS.duration_ms)) };
}

/**
 * Island interaction settings: Temporary Dismiss, Timer on island, Pinned media.
 * Every option here is read by the overlay (no UI-only switches).
 */
export function IslandInteractionPanel({
  config,
  onChange,
}: {
  config: DynamicIslandConfig;
  onChange: (next: DynamicIslandConfig) => void;
}) {
  const { t } = useI18n();
  const d = normalizeTemporaryDismiss(config.temporary_dismiss);
  const tm = normalizeTimerActivity(config.timer_activity);
  const pm = normalizePinnedMedia(config.pinned_media);
  const setD = (patch: Partial<IslandTemporaryDismissSettings>) =>
    onChange({ ...config, temporary_dismiss: { ...d, ...patch } });
  const setT = (patch: Partial<IslandTimerActivitySettings>) =>
    onChange({ ...config, timer_activity: { ...tm, ...patch } });
  const setP = (patch: Partial<IslandPinnedMediaSettings>) =>
    onChange({ ...config, pinned_media: { ...pm, ...patch } });
  const dock = normalizePageDock(config.page_dock);
  const setDock = (patch: Partial<IslandPageDockSettings>) =>
    onChange({ ...config, page_dock: { ...dock, ...patch } });
  const toggleDockItem = (id: string) => {
    const on = dock.items.includes(id);
    const next = on ? dock.items.filter((x) => x !== id) : [...dock.items, id];
    // Keep the canonical page order so the dock never reshuffles.
    setDock({ items: NOTCH_HUB_PAGES.filter((p) => next.includes(p)) });
  };
  const chip = (id: string, label: string, Icon: typeof Pin, on: boolean, toggle: () => void) => (
    <button
      key={id}
      type="button"
      aria-pressed={on}
      disabled={!dock.enabled}
      onClick={toggle}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
        on
          ? 'border-white/40 bg-white/15 text-[var(--text-primary)]'
          : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-white/25'
      }`}
    >
      <Icon className="h-3 w-3" />
      {label}
    </button>
  );
  const k = (key: string, vars?: Record<string, string | number>) => t(`dynamic-island:interaction.${key}`, vars);
  const shortcut = config.global_hotkey_enabled !== false ? config.global_hotkey_shortcut || 'alt+shift+i' : null;
  const pinProvider = (pm.pin?.provider && pm.pin.provider in MEDIA_PROVIDER_LABEL ? pm.pin.provider : 'unknown') as MediaProvider;

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-3">
      <StudioSection
        title={k('dismissTitle')}
        description={k('dismissSubtitle')}
        right={
          <StudioButton size="sm" variant="ghost" onClick={() => void tauriClient.islandRestoreTemporary()}>
            {k('restoreNow')}
          </StudioButton>
        }
      >
        <StudioToggle checked={d.enabled} onChange={(enabled) => setD({ enabled })} label={k('dismissEnabled')} />
        <StudioSlider
          label={k('dismissDuration')}
          valueLabel={`${Math.round(d.duration_ms / 1000)} s`}
          min={5}
          max={120}
          step={5}
          disabled={!d.enabled}
          value={Math.round(d.duration_ms / 1000)}
          onChange={(v) => setD({ duration_ms: v * 1000 })}
        />
        <div className={`space-y-1.5 ${d.enabled ? '' : 'opacity-45'}`}>
          <span className="block text-[11px] text-[var(--text-secondary)]">{k('restoreAnimation')}</span>
          <StudioSelect
            value={d.restore_preset}
            disabled={!d.enabled}
            onChange={(ev) => setD({ restore_preset: ev.target.value })}
          >
            <option value="">{k('sameAsEntrance')}</option>
            {ENTRANCE_PRESET_IDS.map((id) => (
              <option key={id} value={id}>
                {t(`dynamic-island:entrance.presets.${id}`)}
              </option>
            ))}
          </StudioSelect>
        </div>
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          {shortcut ? k('shortcutHint', { shortcut: shortcut.toUpperCase() }) : k('shortcutDisabledHint')}
        </p>
      </StudioSection>

      <StudioSection title={k('timerTitle')} description={k('timerSubtitle')}>
        <StudioToggle checked={tm.show_on_island} onChange={(show_on_island) => setT({ show_on_island })} label={k('timerShow')} />
        <div className={`space-y-1.5 ${tm.show_on_island ? '' : 'opacity-45'}`}>
          <span className="block text-[11px] text-[var(--text-secondary)]">{k('timerStyle')}</span>
          <StudioSelect
            value={tm.compact_style}
            disabled={!tm.show_on_island}
            onChange={(ev) => setT({ compact_style: ev.target.value === 'ring' ? 'ring' : 'digits' })}
          >
            <option value="digits">{k('styleDigits')}</option>
            <option value="ring">{k('styleRing')}</option>
          </StudioSelect>
        </div>
        <StudioSlider
          label={k('completionHold')}
          valueLabel={`${Math.round(tm.completion_hold_ms / 1000)} s`}
          min={0}
          max={60}
          step={1}
          value={Math.round(tm.completion_hold_ms / 1000)}
          onChange={(v) => setT({ completion_hold_ms: v * 1000 })}
        />
        <StudioToggle checked={tm.completion_chime} onChange={(completion_chime) => setT({ completion_chime })} label={k('completionChime')} />
        <StudioToggle
          checked={tm.completion_notification}
          onChange={(completion_notification) => setT({ completion_notification })}
          label={k('completionNotification')}
        />
      </StudioSection>

      <StudioSection title={k('pinTitle')} description={k('pinSubtitle')}>
        <StudioToggle
          checked={pm.pin_activity_enabled}
          onChange={(pin_activity_enabled) => setP({ pin_activity_enabled })}
          label={k('pinEnabled')}
        />
        <StudioToggle
          checked={pm.always_visible}
          disabled={!pm.pin_activity_enabled}
          onChange={(always_visible) => setP({ always_visible })}
          label={k('pinAlways')}
          description={k('pinAlwaysDesc')}
        />
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2.5">
          <span className="flex min-w-0 items-center gap-2 text-[11px]">
            <Pin className={`h-3.5 w-3.5 shrink-0 ${pm.pin ? 'fill-current' : 'opacity-40'}`} />
            {pm.pin ? (
              <span className="min-w-0">
                <span className="block truncate font-medium text-[var(--text-primary)]">
                  {pm.pin.title || MEDIA_PROVIDER_LABEL[pinProvider]}
                </span>
                <span className="block truncate text-[var(--text-muted)]">
                  {MEDIA_PROVIDER_LABEL[pinProvider]}
                  {pm.pin.artist ? ` · ${pm.pin.artist}` : ''}
                </span>
              </span>
            ) : (
              <span className="text-[var(--text-muted)]">{k('noPin')}</span>
            )}
          </span>
          {pm.pin && (
            <StudioButton size="sm" variant="secondary" onClick={() => setP({ pin: null, always_visible: false })}>
              {k('unpin')}
            </StudioButton>
          )}
        </div>
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">{k('providersHint')}</p>
      </StudioSection>

      <StudioSection
        className="xl:col-span-3"
        title={t('dynamic-island:pageDock.title')}
        description={t('dynamic-island:pageDock.subtitle')}
      >
        <div className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
          <StudioToggle checked={dock.enabled} onChange={(enabled) => setDock({ enabled })} label={t('dynamic-island:pageDock.enabled')} />
          <StudioToggle
            checked={dock.open_by_default}
            disabled={!dock.enabled}
            onChange={(open_by_default) => setDock({ open_by_default })}
            label={t('dynamic-island:pageDock.openByDefault')}
          />
        </div>
        <div className={`space-y-2 ${dock.enabled ? '' : 'opacity-45'}`}>
          <span className="block text-[11px] text-[var(--text-secondary)]">{t('dynamic-island:pageDock.items')}</span>
          <div className="flex flex-wrap gap-1.5">
            {NAV_ITEMS.map(({ id, icon, labelKey }) => chip(id, t(labelKey), icon, dock.items.includes(id), () => toggleDockItem(id)))}
            {chip('quick_settings', t('lighting:quickSettings.tooltip'), Palette, dock.show_quick_settings, () =>
              setDock({ show_quick_settings: !dock.show_quick_settings })
            )}
            {chip('collapse', t('media:controls.collapse'), ChevronsUp, dock.show_collapse, () =>
              setDock({ show_collapse: !dock.show_collapse })
            )}
          </div>
        </div>
      </StudioSection>
    </div>
  );
}
