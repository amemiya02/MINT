import { type ReactNode, useCallback, useState } from "react";

const batch = 200;

/**
 * Render a list of any length in batches, so opening it does not wait for thousands of elements.
 * Show the first `limit` of `total` items and `more` after them, inside a `mint-scroll` element:
 * the next batch joins as the end comes into view. Another `list` starts over; `atLeast` items
 * are always shown.
 */
export function useBatches(
  total: number,
  { list, atLeast = 0 }: { readonly list?: unknown; readonly atLeast?: number } = {},
): { readonly limit: number; readonly more: ReactNode } {
  const [grown, setGrown] = useState({ list, limit: batch });
  const limit = Math.max(grown.list === list ? grown.limit : batch, atLeast);
  const watchEnd = useCallback(
    (end: HTMLElement | null) => {
      if (!end) return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting))
            setGrown({ list, limit: limit + batch });
        },
        { root: end.closest(".mint-scroll"), rootMargin: "800px" },
      );
      observer.observe(end);
      return () => observer.disconnect();
    },
    [list, limit],
  );
  // A new element for every batch: an end that stays in view is not reported again.
  return { limit, more: limit < total && <div key={limit} ref={watchEnd} className="h-px" /> };
}
