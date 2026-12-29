import type {
  AudioSpectrumFrame,
  LightingStudioConfig,
} from '../../../types/liquidGlass.ts';

export interface AudioReactiveData {
  playing: boolean;
  /** Back-compat alias for rms used across canvas overlays */
  amplitude: number;
  rms: number;
  peak: number;
  subBass: number;
  bass: number;
  midrange: number;
  highMid: number;
  treble: number;
  beat: number;
  transient: number;
  energy: number;
  /** Normalized 24-band logarithmic FFT spectrum [0..1] */
  frequencySpectrum: Float32Array;
  /** Normalized 32-sample signed time-domain PCM waveform [-1..1] */
  waveform: Float32Array;
  /** Internal sliding detectors */
  _prevEnergy: number;
  _bassAvg: number;
  _cooldownSec: number;
}

export function createAudioReactiveState(): AudioReactiveData {
  return {
    playing: false,
    amplitude: 0,
    rms: 0,
    peak: 0,
    subBass: 0,
    bass: 0,
    midrange: 0,
    highMid: 0,
    treble: 0,
    beat: 0,
    transient: 0,
    energy: 0,
    frequencySpectrum: new Float32Array(24),
    waveform: new Float32Array(32),
    _prevEnergy: 0,
    _bassAvg: 0,
    _cooldownSec: 0,
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp11(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function avgSlice(arr: readonly number[] | undefined, from: number, to: number): number {
  if (!arr || arr.length === 0) return 0;
  const lo = Math.max(0, from);
  const hi = Math.min(arr.length, to);
  if (hi <= lo) return 0;
  let sum = 0;
  for (let i = lo; i < hi; i++) sum += arr[i];
  return sum / (hi - lo);
}

/**
 * Steps a pre-allocated AudioReactiveData container smoothly from raw Rust WASAPI FFT + waveform data
 * at the WebGL render loop rate without creating garbage or dropping fast musical transients.
 *
 * Reactivity follows the audio that is actually coming out of the speakers. `isMediaPlaying`
 * (GSMTC) is only a hint: browsers and games often report a paused or missing session while
 * sound plays, so without the hint the signal just has to clear a slightly higher noise floor,
 * which keeps short UI sounds from twitching the visuals.
 */
/** Noise-floor multiplier used when no media session vouches for playback. */
export const UNHINTED_FLOOR_SCALE = 2.5;

/** Whether the frame is music to react to: louder than the noise floor, or vouched for. */
export function isAudible(
  frame: AudioSpectrumFrame | undefined,
  isMediaPlaying: boolean,
  config: Pick<LightingStudioConfig, 'audio_reactivity_enabled' | 'noise_threshold'>
): frame is AudioSpectrumFrame {
  if (!config.audio_reactivity_enabled || !frame) return false;
  const floor = Math.max(0.002, config.noise_threshold ?? 0.015);
  const level = clamp01(frame.amplitude);
  return isMediaPlaying ? frame.playing || level >= floor : level >= floor * UNHINTED_FLOOR_SCALE;
}

export function stepAudioReactiveState(
  target: AudioReactiveData,
  incoming: AudioSpectrumFrame | undefined,
  isMediaPlaying: boolean,
  config: Pick<
    LightingStudioConfig,
    | 'audio_reactivity_enabled'
    | 'audio_sensitivity'
    | 'bass_sensitivity'
    | 'mid_sensitivity'
    | 'treble_sensitivity'
    | 'noise_threshold'
    | 'beat_detection_enabled'
    | 'beat_threshold'
    | 'attack_speed'
    | 'release_speed'
    | 'smoothing'
  >,
  dt = 1 / 60
): void {
  const safeDt = Math.max(1 / 240, Math.min(0.05, Number.isFinite(dt) ? dt : 1 / 60));
  const aboveFloor = isAudible(incoming, isMediaPlaying, config);
  const rawRms = config.audio_reactivity_enabled && incoming ? clamp01(incoming.amplitude) : 0;

  const sens = Math.max(0.2, config.audio_sensitivity ?? 1.0);
  const bassGain = sens * (config.bass_sensitivity ?? 1.15);
  const midGain = sens * (config.mid_sensitivity ?? 1.0);
  const trebleGain = sens * (config.treble_sensitivity ?? 1.05);

  const smoothScale = 1 - clamp01(config.smoothing ?? 0.35) * 0.6;
  const attackRate = (14 + clamp01(config.attack_speed ?? 0.55) * 34) * smoothScale;
  const releaseRate = (3 + clamp01(config.release_speed ?? 0.22) * 14) * smoothScale;

  const alphaAttack = 1 - Math.exp(-attackRate * safeDt);
  const alphaRelease = 1 - Math.exp(-releaseRate * safeDt);
  const envStep = (cur: number, goal: number) =>
    cur + (goal - cur) * (goal > cur ? alphaAttack : alphaRelease);

  const spec = aboveFloor ? incoming!.spectrum : undefined;

  const goalRms = aboveFloor ? clamp01(rawRms * (0.72 + sens * 0.28)) : 0;
  const goalPeak = aboveFloor ? clamp01(incoming!.peak * (0.75 + sens * 0.25)) : 0;
  const goalSubBass = aboveFloor
    ? clamp01(
        (incoming!.sub_bass ?? avgSlice(spec, 0, 3)) * (0.6 + bassGain * 0.35)
      )
    : 0;
  const goalBass = aboveFloor
    ? clamp01((incoming!.bass ?? avgSlice(spec, 3, 7)) * (0.65 + bassGain * 0.3))
    : 0;
  const goalMid = aboveFloor
    ? clamp01((incoming!.mid ?? avgSlice(spec, 7, 14)) * (0.65 + midGain * 0.35))
    : 0;
  const goalHighMid = aboveFloor
    ? clamp01(
        (incoming!.high_mid ?? avgSlice(spec, 14, 19)) * (0.65 + midGain * 0.35)
      )
    : 0;
  const goalTreble = aboveFloor
    ? clamp01((incoming!.treble ?? avgSlice(spec, 19, 24)) * (0.65 + trebleGain * 0.35))
    : 0;

  target.rms = envStep(target.rms, goalRms);
  target.amplitude = target.rms;
  target.peak = envStep(target.peak, goalPeak);
  target.subBass = envStep(target.subBass, goalSubBass);
  target.bass = envStep(target.bass, goalBass);
  target.midrange = envStep(target.midrange, goalMid);
  target.highMid = envStep(target.highMid, goalHighMid);
  target.treble = envStep(target.treble, goalTreble);

  const goalEnergy = clamp01(
    incoming?.energy !== undefined && aboveFloor
      ? incoming.energy
      : target.rms * 0.42 +
          target.subBass * 0.2 +
          target.bass * 0.2 +
          target.midrange * 0.1 +
          target.treble * 0.08
  );
  target.energy = envStep(target.energy, goalEnergy);

  // Instantaneous transient detection + Rust flux fusion (refresh-rate independent:
  // k = 13.39/s matches the original 0.2 per-frame EMA at 60 Hz across 24–240 Hz).
  const energyDelta = Math.max(0, goalEnergy - target._prevEnergy);
  const prevEnergyAlpha = 1 - Math.exp(-13.39 * safeDt);
  target._prevEnergy += (goalEnergy - target._prevEnergy) * prevEnergyAlpha;
  const incomingTransient = aboveFloor ? clamp01(incoming!.transient ?? 0) : 0;
  const goalTransient = aboveFloor
    ? clamp01(Math.max(incomingTransient, energyDelta * 4.2))
    : 0;
  target.transient =
    goalTransient > target.transient
      ? goalTransient
      : target.transient * Math.exp(-16 * safeDt);

  // Adaptive Beat Detection with refractory cooldown preventing false jitter
  target._cooldownSec = Math.max(0, target._cooldownSec - safeDt);
  const beatEnabled = config.beat_detection_enabled !== false;
  const lowInstant = goalSubBass * 0.55 + goalBass * 0.45;
  const beatThresh = Math.max(1.05, config.beat_threshold ?? 1.35);

  let detectedBeat = 0;
  if (aboveFloor && beatEnabled) {
    const incomingBeat = clamp01(incoming!.beat);
    if (incomingBeat > 0.15) {
      detectedBeat = incomingBeat;
    } else if (
      target._cooldownSec <= 0 &&
      lowInstant > Math.max(0.14, target._bassAvg * beatThresh)
    ) {
      detectedBeat = clamp01((lowInstant - target._bassAvg) * 3.0);
      target._cooldownSec = 0.11;
    }
  }
  // k = 7.67/s matches the original 0.12 per-frame EMA at 60 Hz across all refresh rates.
  const bassAvgAlpha = 1 - Math.exp(-7.67 * safeDt);
  target._bassAvg += (lowInstant - target._bassAvg) * bassAvgAlpha;
  target.beat =
    detectedBeat > target.beat
      ? detectedBeat
      : target.beat * Math.exp(-11.5 * safeDt);

  // 24 logarithmic FFT spectrum bands
  for (let i = 0; i < target.frequencySpectrum.length; i++) {
    const g = aboveFloor && spec && i < spec.length ? clamp01(spec[i]) : 0;
    target.frequencySpectrum[i] = envStep(target.frequencySpectrum[i], g);
  }

  // 32 real time-domain PCM waveform points (fast envelope so waveform tracks rhythm cleanly)
  const rawWave = aboveFloor ? incoming!.waveform : undefined;
  const waveAlpha = aboveFloor ? 1 - Math.exp(-36 * safeDt) : 1 - Math.exp(-14 * safeDt);
  for (let i = 0; i < target.waveform.length; i++) {
    let goalSample = 0;
    if (aboveFloor && rawWave && rawWave.length > 0) {
      const idx = Math.min(rawWave.length - 1, Math.floor((i / target.waveform.length) * rawWave.length));
      goalSample = clamp11(rawWave[idx]);
    } else if (aboveFloor && spec && spec.length > 0) {
      // Phase-coherent reconstruction when upstream mock lacks explicit PCM waveform
      const phase = (i / target.waveform.length) * Math.PI * 2;
      goalSample = clamp11(
        Math.sin(phase) * (target.bass * 0.6) +
          Math.sin(phase * 3) * (target.midrange * 0.35) +
          Math.sin(phase * 7) * (target.treble * 0.25)
      );
    }
    target.waveform[i] =
      target.waveform[i] + (goalSample - target.waveform[i]) * waveAlpha;
  }

  target.playing = Boolean(aboveFloor && (target.rms > 0.008 || target.bass > 0.02));
}
