import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button } from "../ui/controls.tsx";
import { useLoaded } from "./useLoaded.ts";

const zoteroPageSize = 50;

export interface ZoteroSearch {
  readonly query: string;
  readonly start: number;
}

/** One page of the author's Zotero library. Nothing is read before there is a search. */
export function useZoteroLibrary(search: ZoteroSearch | null) {
  const platform = usePlatform();
  const { value, loading, failed } = useLoaded(
    () => search && platform.listZoteroItems(search.start, search.query || undefined),
    [platform, search],
  );
  return { page: search && !loading ? value : undefined, loading, failed };
}

export function ZoteroPager({
  start,
  hasNext,
  onNavigate,
}: {
  readonly start: number;
  readonly hasNext: boolean;
  readonly onNavigate: (nextStart: number) => void;
}) {
  const t = useT();
  if (start <= 0 && !hasNext) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        className="mint-btn-ghost mint-btn-sm"
        disabled={start === 0}
        onClick={() => onNavigate(start - zoteroPageSize)}
      >
        {t("zotero.previous")}
      </Button>
      <Button
        className="mint-btn-ghost mint-btn-sm"
        disabled={!hasNext}
        onClick={() => onNavigate(start + zoteroPageSize)}
      >
        {t("zotero.more")}
      </Button>
    </div>
  );
}
