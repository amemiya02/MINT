import type { TabStore } from "../tabs/tab-store.ts";

/** How long typing must pause before a document is saved automatically. */
const delayMs = 1000;

export interface AutosaveOptions {
  readonly store: TabStore;
  /** Whether autosave is on right now (the `autosave` setting); read each time a save is due. */
  readonly isEnabled: () => boolean;
}

/**
 * Saves a document once typing in it has paused for about a second. Saving goes
 * through the tab store's normal save, so it behaves exactly like the save command.
 */
export interface Autosave {
  /** Tell autosave that the user edited a tab; restarts that tab's countdown. */
  edited(id: number): void;
  /** Cancel every pending save. */
  dispose(): void;
}

export function createAutosave({ store, isEnabled }: AutosaveOptions): Autosave {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();

  function cancel(id: number) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }

  function edited(id: number) {
    cancel(id);
    if (isEnabled())
      timers.set(
        id,
        setTimeout(() => save(id), delayMs),
      );
  }

  function save(id: number) {
    timers.delete(id);
    const tab = store.getState().tabs.find((t) => t.documentId === id);
    // A notice about a change on disk must be settled by the user, never overwritten.
    // An untitled document waits for the user to give it a place: autosave never asks.
    if (!tab?.dirty || tab.external || tab.path === null || !isEnabled()) return;
    // The user is deciding whether to keep these changes. Look again once they have.
    if (store.isClosing(id)) edited(id);
    else void store.save(tab.id);
  }

  return {
    edited,
    dispose() {
      for (const id of [...timers.keys()]) cancel(id);
    },
  };
}
