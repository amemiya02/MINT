import { useCallback, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { Platform, ZoteroPage } from "../platform/platform.ts";

export const zoteroPageSize = 50;

export interface ZoteroPageState {
  readonly page: ZoteroPage;
  readonly query: string;
  readonly start: number;
}

/** Paginated Zotero library fetcher with stale-response suppression. */
export function useZoteroLibrary(platform: Platform) {
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<ZoteroPageState>();
  const readId = useRef(0);

  const reset = useCallback(() => {
    readId.current++;
    setResults(undefined);
    setLoading(false);
    setFailed(false);
  }, []);

  const load = useCallback(
    async (query = "", start = 0, canDeliver?: () => boolean) => {
      const id = ++readId.current;
      setLoading(true);
      setFailed(false);
      setResults(undefined);
      try {
        const page = await platform.listZoteroItems(start, query || undefined);
        if (id === readId.current && (!canDeliver || canDeliver())) {
          setResults({ page, query, start });
        }
      } catch {
        if (id === readId.current) setFailed(true);
      } finally {
        if (id === readId.current) setLoading(false);
      }
    },
    [platform],
  );

  return { loading, failed, results, load, reset };
}

export function ZoteroPager({
  start,
  hasNext,
  onNavigate,
  variant = "ghost",
}: {
  readonly start: number;
  readonly hasNext: boolean;
  readonly onNavigate: (nextStart: number) => void;
  readonly variant?: "ghost" | "outline";
}) {
  const t = useT();
  if (start <= 0 && !hasNext) return null;
  if (variant === "outline") {
    return (
      <>
        {start > 0 && (
          <button
            className="mint-btn mint-btn-sm mt-3 me-2"
            type="button"
            onClick={() => onNavigate(start - zoteroPageSize)}
          >
            {t("zotero.previous")}
          </button>
        )}
        {hasNext && (
          <button
            className="mint-btn mint-btn-sm mt-3"
            type="button"
            onClick={() => onNavigate(start + zoteroPageSize)}
          >
            {t("zotero.more")}
          </button>
        )}
      </>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className="mint-btn mint-btn-ghost mint-btn-sm"
        disabled={start === 0}
        onClick={() => onNavigate(start - zoteroPageSize)}
      >
        {t("zotero.previous")}
      </button>
      <button
        type="button"
        className="mint-btn mint-btn-ghost mint-btn-sm"
        disabled={!hasNext}
        onClick={() => onNavigate(start + zoteroPageSize)}
      >
        {t("zotero.more")}
      </button>
    </div>
  );
}
