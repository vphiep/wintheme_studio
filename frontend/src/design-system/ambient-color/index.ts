export * from './core/AmbientColorTypes';
export {
  AMBIENT_COLOR_PRESETS,
  AmbientColorEngine,
  createDefaultPalette,
  DEFAULT_AMBIENT_COLOR_CONFIG,
  validateAmbientColorConfig,
} from './core/AmbientColorEngine';
export {
  AMBIENT_COLOR_STORAGE_KEY,
  useAmbientColorStore,
} from './core/AmbientColorStore';
export {
  AmbientColorProvider,
  useAmbientColorContext,
} from './core/AmbientColorProvider';
export {
  useAmbientColor,
  type UseAmbientColorOptions,
  type UseAmbientColorReturn,
} from './hooks/useAmbientColor';
export { useImagePalette } from './hooks/useImagePalette';
export {
  extractPaletteFromImage,
  extractPaletteFromSampledPixels,
  getSharedPaletteCache,
  PaletteCache,
} from './extraction/PaletteExtractor';
export { AmbientLighting } from './rendering/AmbientLighting';
export { AmbientGradient } from './rendering/AmbientGradient';
export { AmbientBlur } from './rendering/AmbientBlur';
export { AmbientGlow } from './rendering/AmbientGlow';
export { YOUTUBE_AMBIENT_PRESET } from './presets/youtube-ambient';
export { APPLE_MUSIC_AMBIENT_PRESET } from './presets/apple-music-ambient';
export {
  LIQUID_GLASS_AMBIENT_PRESET,
  MINIMAL_AMBIENT_PRESET,
} from './presets/liquid-glass-ambient';
