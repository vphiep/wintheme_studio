import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Check, ListMusic, MicVocal, Redo2, SplitSquareHorizontal, Undo2, X } from 'lucide-react';
import { useI18n } from '../../../localization';
import { useGlassSkin } from '../fullscreenTheme';
import { FULLSCREEN_VIEWS, type FullscreenView } from '../fullscreenViews';
import { type Scope } from './schema';
import { PersonalizationPanel, type PanelTab } from './PersonalizationPanel';
import { viewName } from './SettingRow';
import type { Personalization } from './usePersonalization';

/** Where the player is drawn while the Studio is open, in window pixels. */
export interface PreviewFrame {
  x: number;
  y: number;
  scale: number;
  /** Size of the screen being shown. */
  width: number;
  height: number;
}
export interface PreviewState {
  view: FullscreenView;
  lyrics: boolean;
  queue: boolean;
}

const SCREENS = {
  own: null,
  '16:9': [1920, 1080],
  '21:9': [2560, 1080],
  '16:10': [1920, 1200],
  '4:3': [1440, 1080],
  '9:16': [1080, 1920],
} as const satisfies Record<string, readonly [number, number] | null>;
type Screen = keyof typeof SCREENS;

/** The Studio's own accent: it must stay readable whatever the look being edited does. */
const ACCENT = '#7CC4FF';

interface StudioProps {
  personal: Personalization;
  preview: PreviewState;
  onPreview: (p: PreviewState) => void;
  onFrame: (f: PreviewFrame) => void;
  onClose: () => void;
  image: string | null;
  onImage: (url: string | null) => void;
  hasLighting: boolean;
  /** What in the preview is made up because nothing real is there. */
  sampleMedia: boolean;
  sampleLyrics: boolean;
  reducedMotion: boolean;
}

/**
 * The Personalization Studio: the player itself, drawn smaller and untouchable, with every setting
 * beside it. Edits a draft; the player, its saved look and the music only change with "Apply".
 */
export function FullscreenPersonalizationStudio(props: StudioProps) {
  const { personal, preview, onPreview, onFrame, onClose, sampleMedia, sampleLyrics, reducedMotion } = props;
  const { t } = useI18n();
  const k = (key: string, params?: Record<string, string | number>) => t(`player-studio:${key}`, params);
  const panel = useGlassSkin('sheet', true);
  const session = personal.session!;
  const { draft } = session;
  const [tab, setTab] = useState<PanelTab>('appearance');
  const [scope, setScope] = useState<Scope>('global');
  const [screen, setScreen] = useState<Screen>('own');
  const [leaving, setLeaving] = useState(false);
  const [applied, setApplied] = useState(false);
  const profile = personal.state.profiles.find((p) => p.id === session.profileId);

  // --- the preview's place -------------------------------------------------------------------
  const hole = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = hole.current;
    if (!el) return;
    const place = () => {
      const box = { x: el.offsetLeft, y: el.offsetTop, w: el.clientWidth, h: el.clientHeight };
      const [width, height] = SCREENS[screen] ?? [window.innerWidth, window.innerHeight];
      const scale = Math.min(box.w / width, box.h / height);
      if (!(scale > 0)) return;
      onFrame({ width, height, scale, x: box.x + (box.w - width * scale) / 2, y: box.y + (box.h - height * scale) / 2 });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [screen, onFrame]);

  const showView = (view: FullscreenView) => {
    onPreview({ ...preview, view });
    setScope((s) => (s === 'global' ? s : view));
  };

  // --- keys ----------------------------------------------------------------------------------
  const leave = () => (personal.dirty ? setLeaving(true) : onClose());
  const apply = () => {
    personal.apply();
    setApplied(true);
  };
  useEffect(() => {
    if (!applied) return;
    const id = window.setTimeout(() => setApplied(false), 1800);
    return () => window.clearTimeout(id);
  }, [applied]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches('textarea, input[type=text]');
      const key = e.key.toLowerCase();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (leaving) setLeaving(false);
        else if (typing) (e.target as HTMLElement).blur();
        else leave();
      } else if ((e.ctrlKey || e.metaKey) && key === 's') {
        e.preventDefault();
        if (personal.dirty) apply();
      } else if ((e.ctrlKey || e.metaKey) && !typing && (key === 'z' || key === 'y')) {
        e.preventDefault();
        if (key === 'y' || e.shiftKey) personal.redo();
        else personal.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const compare = (on: boolean) => () => personal.compare(on);
  const samples = [sampleMedia && k('sample.media'), sampleLyrics && k('sample.lyrics')].filter(Boolean).join(' · ');

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={k('title')}
      data-fs-studio
      data-dirty={personal.dirty || undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.3 }}
      className="absolute inset-0 z-40 grid grid-cols-[minmax(0,1fr)_clamp(400px,32vw,500px)] grid-rows-[auto_minmax(0,1fr)] gap-x-5 text-white"
    >
      {/* What is being edited, and what to do with it */}
      <header className="col-span-2 flex h-[68px] items-center gap-3 px-6">
        <RoundButton id="close" label={k('close')} onPress={leave}>
          <X className="h-[18px] w-[18px]" />
        </RoundButton>
        <div className="mr-2 min-w-0">
          <h1 className="truncate text-[16px] font-semibold leading-tight tracking-[-0.01em]">{k('title')}</h1>
          <p data-fs-studio-status className="truncate text-[12px] leading-tight text-white/50">
            {[profile?.name ?? k('noProfile'), personal.saveFailed ? k('saveFailed') : personal.dirty ? k('unsaved') : k('allSaved')].join(' · ')}
          </p>
        </div>
        <span className="flex-1" />
        <RoundButton id="undo" label={`${k('undo')} (Ctrl+Z)`} disabled={!draft.past.length} onPress={personal.undo}>
          <Undo2 className="h-[18px] w-[18px]" />
        </RoundButton>
        <RoundButton id="redo" label={`${k('redo')} (Ctrl+Y)`} disabled={!draft.future.length} onPress={personal.redo}>
          <Redo2 className="h-[18px] w-[18px]" />
        </RoundButton>
        <button
          type="button"
          data-fs-studio-compare
          aria-pressed={personal.comparing}
          disabled={!personal.dirty}
          title={k('compareHint')}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            personal.compare(true);
          }}
          onPointerUp={compare(false)}
          onPointerCancel={compare(false)}
          onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && personal.compare(true)}
          onKeyUp={compare(false)}
          onBlur={compare(false)}
          className={`flex h-10 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition disabled:opacity-35 ${personal.comparing ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/[0.18]'}`}
        >
          <SplitSquareHorizontal className="h-4 w-4" />
          {k('compare')}
        </button>
        <span aria-hidden className="mx-1 h-6 w-px bg-white/15" />
        <button
          type="button"
          data-fs-studio-discard
          disabled={!personal.dirty}
          onClick={personal.discard}
          className="h-10 rounded-full px-4 text-[13px] font-medium text-white/85 transition hover:bg-white/[0.12] disabled:opacity-35"
        >
          {k('discard')}
        </button>
        <button
          type="button"
          data-fs-studio-save-as
          onClick={() => setTab('profiles')}
          className="h-10 rounded-full bg-white/10 px-4 text-[13px] font-medium transition hover:bg-white/[0.18]"
        >
          {k('saveAs')}
        </button>
        <button
          type="button"
          data-fs-studio-apply
          disabled={!personal.dirty}
          onClick={apply}
          title="Ctrl+S"
          className="flex h-10 items-center gap-2 rounded-full px-5 text-[13px] font-semibold text-black transition hover:brightness-110 disabled:opacity-40"
          style={{ background: ACCENT }}
        >
          {applied && <Check className="h-4 w-4" strokeWidth={2.6} />}
          {k(applied ? 'applied' : 'apply')}
        </button>
      </header>

      {/* The player lies under the empty box: see `PreviewFrame` */}
      <section aria-label={k('preview')} className="flex min-h-0 flex-col pb-6 pl-6">
        <div className="mb-3 flex items-center gap-2">
          <span data-fs-preview-badge className="rounded-full bg-white/[0.12] px-3 py-1 text-[11.5px] font-semibold text-white/90">
            {k(personal.comparing ? 'before' : 'preview')}
          </span>
          {samples && (
            <span data-fs-sample-badge className="truncate rounded-full bg-[#ffd166]/[0.18] px-3 py-1 text-[11.5px] font-medium text-[#ffdf94]">
              {k('sample.badge', { what: samples })}
            </span>
          )}
          <span className="flex-1" />
          <PreviewToggle id="lyrics" on={preview.lyrics || preview.view === 'lyrics_card'} disabled={preview.view === 'lyrics_card'} label={t('dynamic-island:fullscreenPlayer.lyrics')} onPress={() => onPreview({ ...preview, lyrics: !preview.lyrics })}>
            <MicVocal className="h-4 w-4" />
          </PreviewToggle>
          <PreviewToggle id="queue" on={preview.queue} label={k('queue')} onPress={() => onPreview({ ...preview, queue: !preview.queue })}>
            <ListMusic className="h-4 w-4" />
          </PreviewToggle>
          <select
            data-fs-preview-screen
            aria-label={k('screen')}
            title={k('screen')}
            value={screen}
            onChange={(e) => setScreen(e.target.value as Screen)}
            className="h-8 rounded-full border-0 bg-white/10 px-3 text-[12.5px] font-medium text-white outline-none transition hover:bg-white/[0.16] focus-visible:ring-2 focus-visible:ring-white/50 [&>option]:bg-[#222228]"
          >
            {(Object.keys(SCREENS) as Screen[]).map((id) => (
              <option key={id} value={id}>
                {id === 'own' ? k('ownScreen') : id}
              </option>
            ))}
          </select>
        </div>

        <div ref={hole} data-fs-preview-box className="min-h-0 flex-1" />

        <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5" role="radiogroup" aria-label={k('previewView')}>
          {FULLSCREEN_VIEWS.map(({ id, icon: Icon }) => {
            const on = id === preview.view;
            const own = Object.keys(draft.now.modes[id] ?? {}).length;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                data-fs-preview-view={id}
                title={own ? k('ownCount', { count: own }) : undefined}
                onClick={() => showView(id)}
                className={`flex h-10 items-center gap-2 rounded-full px-4 text-[12.5px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
                  on ? 'bg-white/20 text-white' : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" style={on ? { color: ACCENT } : undefined} />
                {viewName(t, id)}
                {own > 0 && <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: ACCENT }} />}
              </button>
            );
          })}
        </div>
      </section>

      <motion.aside
        aria-label={k('settings')}
        initial={reducedMotion ? false : { x: 40, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 34 }}
        className="relative mb-6 mr-6 flex min-h-0 flex-col"
        style={panel?.style}
      >
        {panel?.layers}
        <PersonalizationPanel
          personal={personal}
          tab={tab}
          onTab={setTab}
          view={preview.view}
          scope={scope}
          onScope={setScope}
          accent={ACCENT}
          image={props.image}
          onImage={props.onImage}
          hasLighting={props.hasLighting}
        />
      </motion.aside>

      {leaving && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-black/55" onPointerDown={(e) => e.target === e.currentTarget && setLeaving(false)}>
          <div role="alertdialog" aria-label={k('leave.title')} data-fs-studio-leave className="w-[min(400px,90vw)] rounded-[26px] border border-white/[0.12] bg-[#242429] p-6 text-center shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)]">
            <h2 className="text-[17px] font-semibold">{k('leave.title')}</h2>
            <p className="mt-1.5 text-[13px] leading-snug text-white/60">{k('leave.text')}</p>
            <div className="mt-5 grid gap-2">
              <button
                type="button"
                autoFocus
                data-fs-leave="apply"
                onClick={() => {
                  personal.apply();
                  onClose();
                }}
                className="h-10 rounded-full text-[13.5px] font-semibold text-black"
                style={{ background: ACCENT }}
              >
                {k('leave.apply')}
              </button>
              <button type="button" data-fs-leave="discard" onClick={onClose} className="h-10 rounded-full bg-white/[0.12] text-[13.5px] font-medium transition hover:bg-white/20">
                {k('leave.discard')}
              </button>
              <button type="button" data-fs-leave="stay" onClick={() => setLeaving(false)} className="h-10 rounded-full text-[13.5px] font-medium text-white/65 transition hover:bg-white/[0.08]">
                {k('leave.stay')}
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}

function RoundButton({ id, label, onPress, disabled = false, children }: { id: string; label: string; onPress: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      {...{ [`data-fs-studio-${id}`]: '' }}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onPress}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-white/90 transition hover:bg-white/[0.18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-35"
    >
      {children}
    </button>
  );
}

function PreviewToggle({ id, on, label, onPress, disabled = false, children }: { id: string; on: boolean; label: string; onPress: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      data-fs-preview-toggle={id}
      aria-pressed={on}
      disabled={disabled}
      onClick={onPress}
      className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition disabled:opacity-50 ${on ? 'bg-white/[0.22] text-white' : 'bg-white/[0.07] text-white/60 hover:bg-white/[0.14]'}`}
    >
      {children}
      {label}
    </button>
  );
}
