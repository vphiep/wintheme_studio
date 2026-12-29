import { useMemo, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AmbientWash } from './AmbientWash';
import { FluidBackdrop } from './FluidBackdrop';
import { backdropLook, backdropShade } from './fullscreenBackdrop';
import { rgba } from './fullscreenViews';
import { palettePicture } from './personalization/backgroundImage';
import { deep } from './personalization/colors';
import { useLook } from './personalization/LookContext';
import { css, type ResolvedLook } from './personalization/resolve';

/** The background that is really drawn: without a picture or WebGL another one takes its place. */
export type ShownBackground = ResolvedLook['cfg']['background.type'];

function gradientOf({ palette, accent, cfg }: ResolvedLook): string {
  const strength = cfg['background.gradient'] / 100;
  const colors = (palette ?? [accent, accent.map((v) => Math.round(v * 0.35)), [12, 12, 20]]).map((c) =>
    css(deep(c as [number, number, number], 0.11), strength)
  );
  return `linear-gradient(${cfg['background.angle']}deg, ${colors.join(', ')})`;
}

/** Everything behind the player: picture or gradient, tint, and the shade that keeps text readable. */
export function PlayerBackdrop({
  art,
  image,
  playing,
  suspended,
  onShown,
}: {
  /** The cover, held over the short gap between two songs. */
  art: string | null | undefined;
  /** The user's own picture. */
  image: string | null;
  playing: boolean;
  suspended: boolean;
  /** Told once when the fluid background is not available on this machine. */
  onShown?: (fluidWorks: boolean) => void;
}) {
  const look = useLook();
  const { cfg, view, accent, palette, motion: m } = look;
  const [fluidFailed, setFluidFailed] = useState(false);
  const wanted = cfg['background.type'];
  const type: ShownBackground = (wanted === 'fluid' && fluidFailed) || (wanted === 'image' && !image) ? 'ambient' : wanted;

  const saturation = (cfg['color.mode'] === 'mono' ? 0 : 1) * (cfg['background.saturation'] / 100);
  const opacity = cfg['background.opacity'] / 100;
  // Colours chosen by hand reach the soft backgrounds too: they take the place of the cover.
  const byHand = ['manual', 'gradient', 'aurora'].includes(cfg['color.mode']) && palette;
  const painted = useMemo(() => (byHand ? palettePicture(byHand) : null), [byHand]);
  const soft = painted ?? art;
  const picture = type === 'image' ? image : art;
  const shade = cfg['background.shade'] / 100;
  const box = backdropLook(type === 'gradient' || type === 'plain' ? 'ambient' : type, cfg['background.blur'], view === 'lyrics_card', saturation);
  const layer = (key: string, kind: ShownBackground, inner: CSSProperties, child?: React.ReactNode) => (
    <motion.div
      key={key}
      data-fs-backdrop={kind}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: m.time(1.2) }}
      className="pointer-events-none absolute inset-0"
    >
      {/* Its own element: a new value shows at once, only the change of pictures is a fade. */}
      <div className="absolute inset-0" style={inner}>
        {child}
      </div>
    </motion.div>
  );

  return (
    <>
      <AnimatePresence>
        {type === 'fluid' &&
          soft &&
          layer(
            'fluid',
            type,
            { opacity },
            <FluidBackdrop
              src={soft}
              isPlaying={playing}
              suspended={suspended}
              reducedMotion={m.reduced}
              pace={cfg['background.movement'] / 100}
              vivid={saturation}
              onUnavailable={() => {
                setFluidFailed(true);
                onShown?.(false);
              }}
            />
          )}
        {type === 'ambient' &&
          soft &&
          layer(`wash-${soft.slice(-48)}`, type, { opacity: box.opacity * opacity, transform: `scale(${box.scale})` }, <AmbientWash src={soft} saturate={saturation} />)}
        {(type === 'artwork' || type === 'image') &&
          picture &&
          layer(
            `picture-${picture.slice(-48)}`,
            type,
            { opacity: box.opacity * opacity, filter: box.filter, transform: `scale(${box.scale})` },
            // The scale only hides the soft rim a blur leaves at the edges.
            <img src={picture} alt="" aria-hidden className="h-full w-full object-cover" draggable={false} />
          )}
        {type === 'gradient' && layer('gradient', type, { opacity, background: gradientOf(look) })}
      </AnimatePresence>
      {look.tint && <div aria-hidden data-fs-tint className="pointer-events-none absolute inset-0" style={{ background: look.tint }} />}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            type === 'fluid'
              ? backdropShade(type)
              : `${type === 'plain' ? '' : `${backdropShade(type)}, `}radial-gradient(60% 50% at 75% 70%, ${rgba(accent, 0.13 * (cfg['background.glow'] / 100))}, transparent 70%)`,
          opacity: Math.min(1, shade),
        }}
      />
      {(shade > 1 || look.scrim > 0) && (
        <div
          aria-hidden
          data-fs-scrim
          className="pointer-events-none absolute inset-0 bg-[#050509]"
          style={{ opacity: Math.min(0.85, Math.max(0, shade - 1) * 0.7 + look.scrim) }}
        />
      )}
    </>
  );
}
