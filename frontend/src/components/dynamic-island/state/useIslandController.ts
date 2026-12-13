import { useCallback, useEffect, useRef, useState } from 'react';
import type { DynamicIslandConfig } from '../../../types/liquidGlass.ts';
import { IslandController } from './IslandController.ts';
import type {
  ActivityRegistrationInput,
  IslandControllerEvent,
  IslandControllerSnapshot,
} from './islandTypes.ts';

type ActivityBusListener =
  | { kind: 'register'; activity: ActivityRegistrationInput }
  | { kind: 'complete'; id: string }
  | { kind: 'dismiss'; id: string };

const busListeners = new Set<(msg: ActivityBusListener) => void>();

/**
 * Allows background services (downloads, clipboard, system tasks, custom widgets) to publish
 * activities into the active Dynamic Island Controller without creating a parallel state store.
 */
export const islandActivityBus = {
  register(activity: ActivityRegistrationInput) {
    for (const fn of [...busListeners]) fn({ kind: 'register', activity });
  },
  complete(id: string) {
    for (const fn of [...busListeners]) fn({ kind: 'complete', id });
  },
  dismiss(id: string) {
    for (const fn of [...busListeners]) fn({ kind: 'dismiss', id });
  },
};

export function useIslandController(initialConfig?: Partial<DynamicIslandConfig> | null) {
  const controllerRef = useRef<IslandController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new IslandController(initialConfig);
  }
  const controller = controllerRef.current;

  const [snapshot, setSnapshot] = useState<IslandControllerSnapshot>(() => controller.state);

  useEffect(() => {
    setSnapshot(controller.state);
    const unsub = controller.subscribe(setSnapshot);
    const onBus = (msg: ActivityBusListener) => {
      if (msg.kind === 'register') {
        controller.dispatch({ type: 'REGISTER_ACTIVITY', activity: msg.activity });
      } else if (msg.kind === 'complete') {
        controller.dispatch({ type: 'COMPLETE_ACTIVITY', id: msg.id });
      } else {
        controller.dispatch({ type: 'DISMISS_ACTIVITY', id: msg.id });
      }
    };
    busListeners.add(onBus);
    return () => {
      busListeners.delete(onBus);
      unsub();
      controller.dispose();
    };
  }, [controller]);

  const dispatch = useCallback(
    (event: IslandControllerEvent) => controller.dispatch(event),
    [controller]
  );

  return { controller, snapshot, dispatch };
}
