/**
 * Keeps optimistic partial updates visible while their requests are in flight.
 *
 * A window applies a patch locally at once (so sliders stay responsive), sends it to the
 * backend, and later receives the authoritative object, either as the command result or as a
 * broadcast from another window. Replacing local state with that object would briefly undo
 * patches whose requests have not finished yet. `overlay` re-applies them, in send order, on
 * top of whatever the backend last reported.
 */
export interface PatchReconciler<T extends object> {
  /** Registers a patch that was just sent; returns its id. */
  begin(patch: Partial<T>): number;
  /** Marks a patch as finished (succeeded or failed). */
  end(id: number): void;
  /** Returns `base` with all still-pending patches applied in the order they were sent. */
  overlay(base: T): T;
  pendingCount(): number;
}

export function createPatchReconciler<T extends object>(): PatchReconciler<T> {
  const inflight = new Map<number, Partial<T>>();
  let nextId = 0;

  return {
    begin(patch) {
      nextId += 1;
      inflight.set(nextId, patch);
      return nextId;
    },
    end(id) {
      inflight.delete(id);
    },
    overlay(base) {
      if (inflight.size === 0) return base;
      let merged = base;
      for (const patch of inflight.values()) {
        merged = { ...merged, ...patch };
      }
      return merged;
    },
    pendingCount() {
      return inflight.size;
    },
  };
}
