import type { AudioSpectrumFrame, LightingStudioConfig } from '../../types/liquidGlass.ts';
import { MusicMotion } from './musicMotion.ts';
import { NEUTRAL_TUNING, type VizTuning } from './vizTuning.ts';

/** Gains at which `stepAudioReactiveState` passes values on unchanged: the feed has set them. */
export const NEUTRAL_GAINS = {
  audio_sensitivity: 1,
  bass_sensitivity: 1.15,
  mid_sensitivity: 1,
  treble_sensitivity: 1.05,
} satisfies Partial<LightingStudioConfig>;

/**
 * For the island's own visualizer on the big screen: the same frames, with every value measured
 * against the last seconds of the song (`MusicMotion`), so it moves as clearly as the scenes do.
 */
export function studioFeed(sensitivity: number, now: () => number = () => performance.now(), tuning: VizTuning = NEUTRAL_TUNING) {
  const music = new MusicMotion();
  music.tune(tuning);
  music.setSensitivity(sensitivity);
  let last = 0;
  return (frame: AudioSpectrumFrame): AudioSpectrumFrame => {
    const time = now();
    const dt = last ? Math.min(0.1, (time - last) / 1000) : 1 / 40;
    last = time;
    const audible = frame.playing && frame.amplitude > 0;
    music.hear(frame, audible, dt);
    music.step(dt);
    if (!audible) return frame;
    const mean = (from: number, to: number) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += music.bands[i];
      return sum / (to - from);
    };
    return {
      ...frame,
      amplitude: Math.max(0.12, music.level),
      peak: Math.max(music.level, music.kick),
      sub_bass: Math.max(mean(0, 3), music.kick * 0.9),
      bass: Math.max(mean(3, 7), music.kick * 0.8),
      mid: mean(7, 14),
      high_mid: Math.max(mean(14, 19), music.snare * 0.7),
      treble: Math.max(mean(19, 24), music.hat * 0.6),
      beat: music.kick,
      transient: Math.max(music.snare, music.hat * 0.6),
      energy: music.level * 0.6 + music.drive * 0.4,
      spectrum: Array.from(music.bands),
    };
  };
}
