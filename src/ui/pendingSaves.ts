/** Debounced saves on an object's page, so deleting the object can cancel them first. */
import { createContext, useContext, useEffect, useRef } from 'react';

export interface PendingSaves {
  register(cancel: () => void): () => void;
  cancelAll(): void;
}

export function createPendingSaves(): PendingSaves {
  const cancels = new Set<() => void>();
  return {
    register(cancel) {
      cancels.add(cancel);
      return () => void cancels.delete(cancel);
    },
    cancelAll() {
      for (const cancel of [...cancels]) cancel();
    },
  };
}

export const PendingSavesContext = createContext<PendingSaves | null>(null);

/** While mounted, `cancel` (which must drop this component's unsaved edits) runs when the page's object is deleted. */
export function useCancelOnDelete(cancel: () => void) {
  const ps = useContext(PendingSavesContext);
  const latest = useRef(cancel);
  latest.current = cancel;
  useEffect(() => ps?.register(() => latest.current()), [ps]);
}
