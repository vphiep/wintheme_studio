import { useMemo } from 'react';
import type { MediaSessionInfo } from '../types/liquidGlass';
import { buildMediaOverrideKey, useMediaOverrideStore } from './MediaOverrideStore';
import {
  classifyMediaSession,
  type MediaClassification,
  type MediaContentType,
} from './MediaTypeClassifier';

export function useMediaClassification(media: MediaSessionInfo): {
  classification: MediaClassification;
  overrideKey: string;
  currentOverride: MediaContentType | undefined;
  setClassificationOverride: (type: MediaContentType | null) => void;
} {
  const overrideKey = buildMediaOverrideKey(media);
  const currentOverride = useMediaOverrideStore((s) => s.overrides[overrideKey]);
  const setOverride = useMediaOverrideStore((s) => s.setOverride);

  const classification = useMemo(
    () => classifyMediaSession(media, currentOverride),
    [media, currentOverride]
  );

  return {
    classification,
    overrideKey,
    currentOverride,
    setClassificationOverride: (type) => setOverride(overrideKey, type),
  };
}
