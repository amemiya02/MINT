import { type DependencyList, useEffect, useState } from "react";

interface Loaded<Value> {
  readonly value?: Value;
  readonly loading: boolean;
  readonly failed: boolean;
}

/**
 * Load something for as long as a component needs it, again when one of `needs` changes, and again
 * whenever `watch` hears that it changed. The last value stays meanwhile, and an answer that comes
 * too late is dropped.
 */
export function useLoaded<Value>(
  load: () => Promise<Value> | false | null | undefined,
  needs: DependencyList,
  watch?: (reload: () => void) => () => void,
) {
  const [state, setState] = useState<Loaded<Value>>({ loading: true, failed: false });
  useEffect(
    () => {
      let latest: Promise<Value> | undefined;
      const reload = () => {
        const loading = load();
        if (!loading) return;
        latest = loading;
        setState(({ value }) => ({ value, loading: true, failed: false }));
        loading.then(
          (value) => {
            if (latest === loading) setState({ value, loading: false, failed: false });
          },
          () => {
            if (latest === loading)
              setState(({ value }) => ({ value, loading: false, failed: true }));
          },
        );
      };
      reload();
      const stop = watch?.(reload);
      return () => {
        latest = undefined;
        stop?.();
      };
    },
    // biome-ignore lint/correctness/useExhaustiveDependencies: The caller says what the value depends on.
    needs,
  );
  return state;
}

const changes = new EventTarget();

/** Tell this window that something it shows from the disk has changed. */
export function announceChange(what: string) {
  changes.dispatchEvent(new Event(what));
}

/** Hear about changes in this window and, on request, look again after the author was elsewhere. */
export function watchChanges(what: string, onReturn = false) {
  return (reload: () => void) => {
    changes.addEventListener(what, reload);
    if (onReturn) window.addEventListener("focus", reload);
    return () => {
      changes.removeEventListener(what, reload);
      window.removeEventListener("focus", reload);
    };
  };
}

/** The list of saved writing tasks. */
export const savedTasks = "savedTasks";
