import { RotateCcw } from 'lucide-react';
import { useI18n } from '../../../localization';
import type { FullscreenView } from '../fullscreenViews';
import { ColorField, NumberField, Segmented, Slider, Toggle, Choices } from './controls';
import { DEFAULTS, originOf, setting, type ConfigPatch, type FullscreenConfig, type Look, type Scope, type SettingId } from './schema';

export const viewName = (t: (key: string) => string, view: FullscreenView) =>
  t(view === 'glass_card' ? 'dynamic-island:fullscreenPlayer.view_glass_card' : `dynamic-island:behavior.presentations.${view}`);

/** Names of the options; the visualizer's come from the player, which shows them too. */
export function optionLabel(t: (key: string) => string, id: SettingId, value: string): string {
  if (id === 'viz.mode') return t(`dynamic-island:fullscreenPlayer.vizModes.${value}`);
  if (id === 'viz.silkStyle') return t(`dynamic-island:fullscreenPlayer.silkStyles.${value}`);
  if (id === 'lyrics.font' && value !== 'match') return t(`player-studio:set.type.font.opt.${value}`);
  if (id === 'lyrics.weight') return t(`player-studio:set.type.weight.opt.${value}`);
  return t(`player-studio:set.${id}.opt.${value}`);
}

export interface RowContext {
  look: Look;
  scope: Scope;
  /** The view in the preview. */
  view: FullscreenView;
  /** The values of `scope`. */
  cfg: FullscreenConfig;
  accent: string;
  onChange: (patch: ConfigPatch, key: string) => void;
  onRelease: (ids: readonly SettingId[], scope: Scope) => void;
}

/** One setting, drawn from its entry in the table: label, control, and where its value comes from. */
export function SettingRow({ id, ctx, disabled = false }: { id: SettingId; ctx: RowContext; disabled?: boolean }) {
  const { t } = useI18n();
  const { look, scope, view, cfg, accent, onChange, onRelease } = ctx;
  const s = setting(id);
  const label = t(`player-studio:set.${id}.label`);
  const hintKey = `player-studio:set.${id}.hint`;
  const hint = t(hintKey);
  const value = cfg[id];
  const set = (v: unknown) => onChange({ [id]: v } as ConfigPatch, `${scope}:${id}`);
  const own = scope === 'global' ? Object.hasOwn(look.global, id) : originOf(look, view, id) === 'mode';
  // A change made for all modes stays invisible in a view that has a value of its own.
  const hiddenHere = scope === 'global' && originOf(look, view, id) === 'mode';
  const elsewhere = s.views && !s.views.includes(view);
  const back = t(scope === 'global' ? 'player-studio:resetOne' : 'player-studio:useShared');

  const reset = own && (
    <button
      type="button"
      data-fs-reset={id}
      aria-label={`${label}: ${back}`}
      title={back}
      onClick={() => onRelease([id], scope)}
      className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/[0.12] hover:text-white"
    >
      <RotateCcw className="h-3.5 w-3.5" />
    </button>
  );

  let side: React.ReactNode = null;
  let below: React.ReactNode = null;
  if (s.kind === 'toggle') {
    side = <Toggle name={id} checked={value as boolean} onChange={set} label={label} accent={accent} disabled={disabled} />;
  } else if (s.kind === 'number') {
    const automatic = value === null;
    const n = (value ?? s.rest ?? s.min) as number;
    side = (
      <>
        {s.def === null && (
          <button
            type="button"
            data-fs-auto={id}
            aria-pressed={automatic}
            disabled={disabled}
            onClick={() => set(automatic ? n : null)}
            className={`h-6 rounded-full px-2.5 text-[11.5px] font-medium transition ${automatic ? 'bg-white/25 text-white' : 'bg-white/[0.08] text-white/60 hover:bg-white/15'}`}
          >
            {t('player-studio:auto')}
          </button>
        )}
        {!automatic && <NumberField name={id} value={n} unit={s.unit} onCommit={set} label={label} disabled={disabled} />}
      </>
    );
    below = <Slider name={id} value={n} min={s.min} max={s.max} step={s.step} onChange={set} accent={automatic ? 'rgba(255,255,255,0.35)' : accent} label={label} disabled={disabled} rest={(DEFAULTS[id] ?? s.rest) as number} />;
  } else if (s.kind === 'color') {
    below = (
      <ColorField
        name={id}
        value={value as string | null}
        rest={s.rest}
        onChange={set}
        label={label}
        autoLabel={s.def === null ? t('player-studio:auto') : undefined}
        pickLabel={t('player-studio:pickColor')}
        disabled={disabled}
      />
    );
  } else {
    const options = s.options.map((o) => ({ value: o, label: optionLabel(t, id, o) }));
    const short = options.length <= 5 && options.reduce((sum, o) => sum + Math.max(4, o.label.length), 0) <= 40;
    below = short ? (
      <Segmented wide name={id} value={value as string} onChange={set} options={options} disabled={disabled} />
    ) : (
      <Choices name={id} value={value as string} values={s.options} onChange={set} label={(o) => optionLabel(t, id, o)} disabled={disabled} />
    );
  }

  return (
    <div data-fs-setting={id} data-origin={own ? scope : undefined} className="px-4 py-2.5">
      <div className="flex min-h-[28px] items-center gap-2">
        {own && <span aria-hidden className="-ml-2.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: accent }} />}
        <span className={`min-w-0 flex-1 text-[13.5px] leading-tight ${disabled ? 'text-white/45' : 'text-white/[0.92]'}`}>{label}</span>
        {reset}
        {side}
      </div>
      {below && <div className="mt-1.5">{below}</div>}
      {hint !== hintKey && <p className="mt-1 text-[11.5px] leading-snug text-white/[0.42]">{hint}</p>}
      {hiddenHere && (
        <p data-fs-own-value className="mt-1 text-[11.5px] leading-snug" style={{ color: accent }}>
          {t('player-studio:ownValue', { view: viewName(t, view) })}{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => onRelease([id], view)} data-fs-release-own={id}>
            {t('player-studio:useShared')}
          </button>
        </p>
      )}
      {elsewhere && (
        <p className="mt-1 text-[11.5px] leading-snug text-white/[0.42]">
          {t('player-studio:onlyIn', { views: s.views!.map((v) => viewName(t, v)).join(', ') })}
        </p>
      )}
    </div>
  );
}
