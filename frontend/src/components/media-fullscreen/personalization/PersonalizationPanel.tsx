import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, AudioLines, Bookmark, ChevronDown, ImagePlus, LayoutGrid, MicVocal, Palette, Play, RotateCcw, Trash2, type LucideIcon } from 'lucide-react';
import { useI18n } from '../../../localization';
import type { FullscreenView } from '../fullscreenViews';
import { removeBackgroundImage, storeBackgroundImage } from './backgroundImage';
import { Segmented } from './controls';
import { applyPreset, currentPreset, presetIds, type PresetKind } from './presets';
import { ProfileManager } from './ProfileManager';
import {
  DEFAULTS,
  SETTING_IDS,
  VIEWS,
  change,
  effective,
  emptyLook,
  groupOf,
  idsIn,
  isActive,
  release,
  setting,
  type ConfigPatch,
  type FullscreenConfig,
  type Scope,
  type SectionId,
  type SettingId,
} from './schema';
import { SettingRow, optionLabel, viewName, type RowContext } from './SettingRow';
import type { Personalization } from './usePersonalization';

export type PanelTab = SectionId | 'profiles';
export const PANEL_TABS: { id: PanelTab; icon: LucideIcon }[] = [
  { id: 'appearance', icon: Palette },
  { id: 'layout', icon: LayoutGrid },
  { id: 'playback', icon: Play },
  { id: 'visualizer', icon: AudioLines },
  { id: 'lyrics', icon: MicVocal },
  { id: 'motion', icon: Activity },
  { id: 'profiles', icon: Bookmark },
];

const PRESETS_OF: Partial<Record<SectionId, PresetKind>> = { appearance: 'theme', layout: 'layout', lyrics: 'lyrics', motion: 'motion' };
/** Small pictures of the themes. */
const THEME_TILES: Record<string, string> = {
  liquid: 'linear-gradient(135deg, #7fd3ff 0%, #6e7bff 45%, #c08bff 100%)',
  minimal: 'linear-gradient(135deg, #2a2a30, #131317)',
  cinema: 'linear-gradient(160deg, #35211b 0%, #0c0a0d 60%, #050506 100%)',
  aurora: 'linear-gradient(135deg, #40e0aa 0%, #38a8f5 38%, #8b62f6 70%, #e268c8 100%)',
  ambient: 'radial-gradient(circle at 25% 25%, #ffb38a, transparent 60%), radial-gradient(circle at 80% 80%, #6a4bc4, #241a5a)',
  mono: 'linear-gradient(135deg, #e6e8ec 0%, #6c7078 55%, #1b1c20 100%)',
  vibrant: 'linear-gradient(135deg, #ff5f7a 0%, #ff9f45 35%, #7b5cff 100%)',
};

/** How many values a view has of its own. */
const overridesIn = (personal: Personalization, view: FullscreenView) => Object.keys(personal.session!.draft.now.modes[view] ?? {}).length;

export function PersonalizationPanel({
  personal,
  tab,
  onTab,
  view,
  scope,
  onScope,
  accent,
  image,
  onImage,
  hasLighting,
}: {
  personal: Personalization;
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  view: FullscreenView;
  scope: Scope;
  onScope: (s: Scope) => void;
  accent: string;
  image: string | null;
  onImage: (url: string | null) => void;
  hasLighting: boolean;
}) {
  const { t } = useI18n();
  const look = personal.session!.draft.now;
  const cfg: FullscreenConfig = scope === 'global' ? { ...DEFAULTS, ...look.global } : effective(look, view);
  const scroller = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise from `scrollTo`.
    scroller.current?.scrollTo({ top: 0 });
  }, [tab]);

  const ctx: RowContext = {
    look,
    scope,
    view,
    cfg,
    accent,
    onChange: (patch, key) => personal.edit((now) => change(now, scope, patch), key),
    onRelease: (ids, at) => personal.edit((now) => release(now, at, ids)),
  };

  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label={t('player-studio:sections')} className="flex w-[84px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-white/10 px-2 py-3 [scrollbar-width:none]">
        {PANEL_TABS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            data-fs-studio-tab={id}
            aria-pressed={tab === id}
            onClick={() => onTab(id)}
            className={`flex flex-col items-center gap-1 rounded-2xl px-1 py-2.5 text-[11px] font-medium leading-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
              tab === id ? 'bg-white/[0.16] text-white' : 'text-white/55 hover:bg-white/[0.08] hover:text-white/90'
            }`}
          >
            <Icon className="h-[19px] w-[19px]" style={tab === id ? { color: accent } : undefined} />
            {t(`player-studio:tab.${id}`)}
          </button>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {tab !== 'profiles' && (
          <div className="shrink-0 border-b border-white/10 px-4 py-3">
            <Segmented
              wide
              name="scope"
              value={scope === 'global' ? 'global' : 'mode'}
              onChange={(v) => onScope(v === 'global' ? 'global' : view)}
              options={[
                { value: 'global', label: t('player-studio:scopeAll') },
                { value: 'mode', label: t('player-studio:scopeOne', { view: viewName(t, view) }) },
              ]}
            />
            <p className="mt-1.5 text-[11.5px] leading-snug text-white/45">
              {scope === 'global'
                ? t('player-studio:scopeAllHint', { count: VIEWS.filter((v) => overridesIn(personal, v)).length })
                : t('player-studio:scopeOneHint', { count: overridesIn(personal, view) })}
            </p>
          </div>
        )}
        <div ref={scroller} data-fs-studio-scroll className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4 [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]">
          {tab === 'profiles' ? (
            <>
              <ProfileManager personal={personal} accent={accent} />
              <Resets personal={personal} view={view} />
            </>
          ) : (
            <Section key={tab} section={tab} ctx={ctx} personal={personal} image={image} onImage={onImage} hasLighting={hasLighting} />
          )}
        </div>
      </div>
    </div>
  );
}

function Section({
  section,
  ctx,
  personal,
  image,
  onImage,
  hasLighting,
}: {
  section: SectionId;
  ctx: RowContext;
  personal: Personalization;
  image: string | null;
  onImage: (url: string | null) => void;
  hasLighting: boolean;
}) {
  const { t } = useI18n();
  const { look, scope, view, accent } = ctx;
  const kind = PRESETS_OF[section];
  const ids = idsIn(section);
  const patch: ConfigPatch = (scope === 'global' ? look.global : look.modes[view]) ?? {};
  const touched = ids.some((id) => Object.hasOwn(patch, id));
  const groups = [...new Set(ids.map(groupOf))];

  return (
    <section data-fs-studio-section={section}>
      <header className="mb-3 flex min-h-[28px] items-center justify-between gap-3 px-1">
        <h2 className="whitespace-nowrap text-[19px] font-semibold tracking-[-0.015em]">{t(`player-studio:tab.${section}`)}</h2>
        <button
          type="button"
          data-fs-reset-section={section}
          disabled={!touched}
          onClick={() => ctx.onRelease(ids, scope)}
          className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-white/[0.08] px-3 text-[12px] font-medium text-white/80 transition hover:bg-white/[0.16] disabled:opacity-30"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {t('player-studio:resetSection')}
        </button>
      </header>
      {section === 'visualizer' && !hasLighting && <Note>{t('dynamic-island:fullscreenPlayer.lightingUnavailable')}</Note>}
      {kind && <Presets kind={kind} ctx={ctx} personal={personal} />}
      {groups.map((group) => (
        <Group key={group} section={section} group={group} ctx={ctx} accent={accent}>
          {section === 'appearance' && group === 'background' && ctx.cfg['background.type'] === 'image' && <PicturePicker image={image} onImage={onImage} />}
        </Group>
      ))}
    </section>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="mb-3 rounded-[14px] bg-white/[0.07] px-4 py-2.5 text-[12.5px] leading-snug text-white/65">{children}</p>
);

function Presets({ kind, ctx, personal }: { kind: PresetKind; ctx: RowContext; personal: Personalization }) {
  const { t } = useI18n();
  const { look, scope, view, accent } = ctx;
  const current = currentPreset(look, scope, kind, view);
  const tiles = kind === 'theme';
  const custom = current === null;
  return (
    <div data-fs-presets={kind} data-current={current ?? 'custom'} className="mb-5">
      <h3 className="mb-1.5 px-1 text-[12px] font-medium text-white/50">{t(`player-studio:presets.${kind}.title`)}</h3>
      <div className={`grid gap-2 ${tiles ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {presetIds(kind).map((id) => {
          const on = current === id;
          return (
            <button
              key={id}
              type="button"
              data-fs-preset={id}
              aria-pressed={on}
              onClick={() => personal.edit((now) => applyPreset(now, scope, kind, id))}
              className={`flex min-w-0 flex-col items-stretch overflow-hidden rounded-[14px] text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                tiles ? 'justify-start' : 'justify-center'
              } ${
                on ? 'bg-white/[0.18] text-white' : 'bg-white/[0.07] text-white/[0.72] hover:bg-white/[0.13] hover:text-white'
              }`}
              style={on ? { boxShadow: `inset 0 0 0 1.5px ${accent}` } : undefined}
            >
              {tiles && <span aria-hidden className="m-[5px] mb-0 block h-10 rounded-[10px]" style={{ background: THEME_TILES[id] }} />}
              <span className={`block px-1.5 font-medium leading-tight ${tiles ? 'pb-2 pt-1.5 text-[11px]' : 'py-2.5 text-center text-[11.5px]'}`}>
                {t(`player-studio:presets.${kind}.${id}`)}
              </span>
            </button>
          );
        })}
        <span
          data-fs-preset-custom
          aria-hidden={!custom}
          className={`grid min-w-0 place-items-center rounded-[14px] border border-dashed px-2 py-2 text-center text-[11.5px] font-medium leading-tight ${
            custom ? 'border-white/45 text-white' : 'border-white/[0.12] text-white/30'
          }`}
        >
          {t('player-studio:presets.custom')}
        </span>
      </div>
    </div>
  );
}

/** Settings of one group. Rows whose switch is right above them come and go with it. */
function Group({ section, group, ctx, accent, children }: { section: SectionId; group: string; ctx: RowContext; accent: string; children?: ReactNode }) {
  const { t } = useI18n();
  const [more, setMore] = useState(false);
  const { cfg, view, scope, look } = ctx;
  const all = idsIn(section, group).filter((id) => scope === 'global' || !setting(id).views || setting(id).views!.includes(view));
  if (!all.length) return null;

  /** The setting elsewhere (or here) that keeps this one from doing anything. */
  const missing = (id: SettingId) =>
    Object.entries(setting(id).needs ?? {}).find(([other, values]) => !values.includes(cfg[other as SettingId])) as [SettingId, readonly string[]] | undefined;
  const usable = (id: SettingId) => !missing(id) || (isActive(id, cfg, view) && scope !== 'global') || (view === 'glass_card' && isActive(id, cfg, view));
  const shown = all.filter((id) => {
    const lack = missing(id);
    return !lack || usable(id) || !all.includes(lack[0]);
  });
  const basic = shown.filter((id) => !setting(id).more);
  const extra = shown.filter((id) => setting(id).more);
  const touchedExtra = extra.some((id) => Object.hasOwn((scope === 'global' ? look.global : look.modes[view]) ?? {}, id));
  const open = more || touchedExtra;
  // Every row waits for the same thing: say so once, with a way to switch it on.
  const locked = shown.every((id) => !usable(id)) ? missing(shown[0]) : undefined;

  return (
    <section data-fs-group={`${section}.${group}`} className="mb-5">
      <h3 className="mb-1.5 px-1 text-[12px] font-medium text-white/50">{t(`player-studio:group.${section}.${group}`)}</h3>
      <div className="overflow-hidden rounded-[18px] bg-white/[0.065]">
        {locked && (
          <div data-fs-locked={locked[0]} className="flex items-center gap-3 bg-white/[0.05] px-4 py-2.5">
            <p className="min-w-0 flex-1 text-[12px] leading-snug text-white/65">
              {t('player-studio:needs', {
                setting: t(`player-studio:set.${locked[0]}.label`),
                value: locked[1].length > 2 ? t('player-studio:needsOther') : locked[1].map((v) => optionLabel(t, locked[0], v)).join(' / '),
              })}
            </p>
            <button
              type="button"
              data-fs-unlock={locked[0]}
              onClick={() => ctx.onChange({ [locked[0]]: locked[1][0] } as ConfigPatch, `unlock:${locked[0]}`)}
              className="h-7 shrink-0 rounded-full px-3 text-[12px] font-semibold text-black"
              style={{ background: accent }}
            >
              {t('player-studio:enable')}
            </button>
          </div>
        )}
        <div className="divide-y divide-white/[0.06]">
          {basic.map((id) => (
            <SettingRow key={id} id={id} ctx={ctx} disabled={!usable(id)} />
          ))}
          {children}
          {open && extra.map((id) => <SettingRow key={id} id={id} ctx={ctx} disabled={!usable(id)} />)}
        </div>
        {extra.length > 0 && !touchedExtra && (
          <button
            type="button"
            data-fs-more={`${section}.${group}`}
            aria-expanded={open}
            onClick={() => setMore((v) => !v)}
            className="flex h-9 w-full items-center justify-center gap-1.5 border-t border-white/[0.06] text-[12px] font-medium text-white/55 transition hover:bg-white/[0.05] hover:text-white/85"
          >
            {t(open ? 'player-studio:less' : 'player-studio:more', { count: extra.length })}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
    </section>
  );
}

function PicturePicker({ image, onImage }: { image: string | null; onImage: (url: string | null) => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-center gap-3">
        {image && <img src={image} alt="" className="h-12 w-20 shrink-0 rounded-[10px] object-cover" />}
        <button
          type="button"
          data-fs-image-pick
          disabled={busy}
          onClick={() => input.current?.click()}
          className="flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-white/[0.12] px-4 text-[13px] font-medium transition hover:bg-white/20 disabled:opacity-50"
        >
          <ImagePlus className="h-4 w-4" />
          {t(image ? 'player-studio:image.change' : 'player-studio:image.pick')}
        </button>
        {image && (
          <button
            type="button"
            data-fs-image-remove
            aria-label={t('player-studio:image.remove')}
            title={t('player-studio:image.remove')}
            onClick={() => {
              removeBackgroundImage();
              onImage(null);
            }}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/70 transition hover:bg-white/[0.16]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        data-fs-image-input
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          void storeBackgroundImage(file).then((url) => {
            setBusy(false);
            setFailed(!url);
            if (url) onImage(url);
          });
        }}
      />
      <p className={`mt-1.5 text-[11.5px] leading-snug ${failed ? 'text-[#ff9f8a]' : 'text-white/[0.42]'}`}>{t(failed ? 'player-studio:image.failed' : 'player-studio:image.hint')}</p>
    </div>
  );
}

/** From one mode to everything. All of it can be undone until it is applied. */
function Resets({ personal, view }: { personal: Personalization; view: FullscreenView }) {
  const { t } = useI18n();
  const look = personal.session!.draft.now;
  const items = [
    {
      id: 'mode',
      label: t('player-studio:resetMode', { view: viewName(t, view) }),
      hint: t('player-studio:resetModeHint'),
      off: !look.modes[view],
      run: () => personal.edit((now) => release(now, view, SETTING_IDS)),
    },
    {
      id: 'all',
      label: t('player-studio:resetAll'),
      hint: t('player-studio:resetAllHint'),
      off: !Object.keys(look.global).length && !Object.keys(look.modes).length,
      run: () => personal.edit(emptyLook()),
    },
  ];
  return (
    <section className="mt-6">
      <h3 className="mb-1.5 px-1 text-[12px] font-medium text-white/50">{t('player-studio:resets')}</h3>
      <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[18px] bg-white/[0.065]">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            data-fs-reset-scope={item.id}
            disabled={item.off}
            onClick={item.run}
            className="block w-full px-4 py-2.5 text-left transition hover:bg-white/[0.06] disabled:opacity-40"
          >
            <span className="flex items-center gap-2 text-[13.5px] text-white/[0.92]">
              <RotateCcw className="h-3.5 w-3.5 text-white/60" />
              {item.label}
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-snug text-white/[0.42]">{item.hint}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
