import { createContext, createElement, useContext, useMemo, useState, type ReactNode } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  resolveSpring,
  SPRING_PRESETS,
  type SpringPhysicsConfig,
  type SpringPresetName,
} from './spring-presets';
import { useAccessibleReducedMotion } from './reduced-motion';

export interface MotionContextValue {
  preset: SpringPresetName;
  customSpring: { stiffness: number; damping: number; mass: number };
  activeSpring: SpringPhysicsConfig;
  reducedMotion: boolean;
  setPreset: (preset: SpringPresetName) => void;
  setCustomSpring: (cfg: { stiffness: number; damping: number; mass: number }) => void;
  getSpring: (preferred?: Exclude<SpringPresetName, 'custom'>) => SpringPhysicsConfig;
}

const MotionEngineContext = createContext<MotionContextValue | null>(null);

export function GlobalMotionProvider({
  children,
  osReducedMotion = false,
}: {
  children: ReactNode;
  osReducedMotion?: boolean;
}) {
  const [preset, setPreset] = useState<SpringPresetName>('smooth');
  const [customSpring, setCustomSpring] = useState({
    stiffness: SPRING_PRESETS.smooth.stiffness,
    damping: SPRING_PRESETS.smooth.damping,
    mass: SPRING_PRESETS.smooth.mass,
  });

  const reducedMotion = useAccessibleReducedMotion(osReducedMotion);

  const value = useMemo<MotionContextValue>(() => {
    const activeSpring = resolveSpring(preset, customSpring);
    return {
      preset,
      customSpring,
      activeSpring,
      reducedMotion,
      setPreset,
      setCustomSpring,
      getSpring: (preferred) => {
        if (preset === 'custom') return activeSpring;
        return preferred ? SPRING_PRESETS[preferred] : activeSpring;
      },
    };
  }, [preset, customSpring, reducedMotion]);

  return createElement(
    MotionEngineContext.Provider,
    { value },
    createElement(MotionConfig, { reducedMotion: reducedMotion ? 'always' : 'user' }, children)
  );
}

export function useMotionEngine(): MotionContextValue {
  const ctx = useContext(MotionEngineContext);
  if (!ctx) {
    return {
      preset: 'smooth',
      customSpring: {
        stiffness: SPRING_PRESETS.smooth.stiffness,
        damping: SPRING_PRESETS.smooth.damping,
        mass: SPRING_PRESETS.smooth.mass,
      },
      activeSpring: SPRING_PRESETS.smooth,
      reducedMotion: false,
      setPreset: () => {},
      setCustomSpring: () => {},
      getSpring: (preferred) => SPRING_PRESETS[preferred ?? 'smooth'],
    };
  }
  return ctx;
}
