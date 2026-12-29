import { createContext, useContext } from 'react';
import type { IslandThemeId } from '../../types/liquidGlass';
import type { IslandControlMaterialTokens } from './islandThemes';

export interface IslandAppearanceContextValue {
  themeId: IslandThemeId;
  tone: 'dark' | 'light' | 'adaptive';
  accentHex: string;
  controlTokens: IslandControlMaterialTokens;
}

/**
 * Single authoritative resolved Appearance context provided by `DynamicIsland` for every
 * child, floating pill, HUD, popover, and portalled context menu inside the Island experience.
 * Standalone previews (e.g. Studio MediaPage) still pass explicit `themeId` props directly.
 */
export const IslandAppearanceContext = createContext<IslandAppearanceContextValue | null>(null);

export function useIslandAppearanceContext(): IslandAppearanceContextValue | null {
  return useContext(IslandAppearanceContext);
}
