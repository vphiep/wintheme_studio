import { useEffect, useRef, type RefObject } from 'react';
import { alignSteppedMotion } from './framePacing';

/**
 * Keeps a disc that is paused with the music on the shared motion grid: resuming gives its
 * animation a new start time, and no event announces that.
 */
export function useAlignedSpin<T extends Element>(playing: boolean): RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (playing && ref.current) alignSteppedMotion(ref.current);
  }, [playing]);
  return ref;
}
