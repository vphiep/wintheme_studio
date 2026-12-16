import { createContext, useContext } from 'react';

/**
 * Island-level "keep open" pin (the controller's `interaction.pinned`), shared with the pin menu
 * deep inside the player views without threading props through every presentation style.
 */
export interface IslandPinOpen {
  pinned: boolean;
  setPinned: (pinned: boolean) => void;
}

export const IslandPinOpenContext = createContext<IslandPinOpen | null>(null);

export function useIslandPinOpen(): IslandPinOpen | null {
  return useContext(IslandPinOpenContext);
}
