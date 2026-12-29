import { createContext, useContext } from 'react';
import { DEFAULTS } from './schema';
import { resolveLook, type ResolvedLook } from './resolve';

const LookContext = createContext<ResolvedLook>(
  resolveLook(DEFAULTS, 'artwork_hero', { accent: [244, 114, 182], palette: null, light: 0 }, false)
);

/** The look of the player around a component. Outside of one: the design's own values. */
export const LookProvider = LookContext.Provider;
export const useLook = () => useContext(LookContext);
