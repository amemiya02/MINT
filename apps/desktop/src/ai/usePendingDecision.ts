import { useEffect, useRef, useState } from "react";

/**
 * Promise-based gate for awaiting an explicit author decision (approve/deny/skip),
 * with automatic abort-signal and unmount cleanup.
 */
export function usePendingDecision<Pending, Decision>(fallbackOnAbort: Decision) {
  const [pending, setPending] = useState<Pending | null>(null);
  const resolver = useRef<((value: Decision) => void) | null>(null);
  const fallback = useRef(fallbackOnAbort);
  fallback.current = fallbackOnAbort;

  useEffect(
    () => () => {
      const resolve = resolver.current;
      resolver.current = null;
      resolve?.(fallback.current);
    },
    [],
  );

  function decide(value: Decision) {
    const resolve = resolver.current;
    resolver.current = null;
    setPending(null);
    resolve?.(value);
  }

  function ask(item: Pending, signal?: AbortSignal, onAsk?: () => void): Promise<Decision> {
    return new Promise<Decision>((resolve) => {
      const onAbort = () => decide(fallback.current);
      resolver.current = (value) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      setPending(item);
      onAsk?.();
    });
  }

  return { pending, ask, decide };
}
