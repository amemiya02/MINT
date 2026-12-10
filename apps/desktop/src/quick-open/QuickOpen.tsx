import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n/index.ts";
import { baseName, documentExtensions, isWithin } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { FuzzyPickerDialog, highlightFuzzyMatch } from "../ui/FuzzyPickerDialog.tsx";
import {
  createFuzzyMatcher,
  type FuzzyMatch,
  type PreparedFuzzyTarget,
  prepareFuzzyTarget,
} from "./fuzzy.ts";

export interface QuickOpenProps {
  readonly platform: Platform;
  /** The open folder, whose documents are offered; without one, only recent documents are. */
  readonly folder: string | null;
  /** Recently opened documents, most recent first. */
  readonly recentDocuments: readonly string[];
  readonly onOpenDocument: (path: string) => void;
  readonly onClose: () => void;
}

interface Candidate {
  readonly path: string;
  /** What is shown and matched: the path relative to the folder, or the full path. */
  readonly label: string;
  readonly target: PreparedFuzzyTarget;
  /** Position in the recent list, or `null` if not recently opened. */
  readonly recent: number | null;
}

interface Result extends Candidate {
  readonly match: FuzzyMatch;
}

/** At most this many results are shown; typing narrows them down. */
const resultLimit = 100;

/** Recently opened documents first (most recent first), then by relevance. */
function rank(candidates: readonly Candidate[], query: string): Result[] {
  const matcher = createFuzzyMatcher(query);
  const results: Result[] = [];
  for (const candidate of candidates) {
    const match = matcher.matchPrepared(candidate.target);
    if (match) results.push({ ...candidate, match });
  }
  const noQuery = query.trim() === "";
  return results.sort(
    (a, b) =>
      (a.recent ?? Number.POSITIVE_INFINITY) - (b.recent ?? Number.POSITIVE_INFINITY) ||
      b.match.score - a.match.score ||
      (noQuery ? 0 : a.label.length - b.label.length) ||
      a.label.localeCompare(b.label),
  );
}

function useCandidates(
  platform: Platform,
  folder: string | null,
  recentDocuments: readonly string[],
): Candidate[] | null {
  const [paths, setPaths] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (folder === null) return;
    let live = true;
    platform.listFolderFiles(folder, documentExtensions).then(
      (listed) => live && setPaths(listed),
      // An unreadable folder simply offers nothing to open.
      () => live && setPaths([]),
    );
    return () => {
      live = false;
    };
  }, [platform, folder]);

  return useMemo(() => {
    const recentByPath = new Map(recentDocuments.map((path, index) => [path, index]));
    if (folder === null) {
      return recentDocuments.map((path, index) => ({
        path,
        label: path,
        target: prepareFuzzyTarget(path),
        recent: index,
      }));
    }
    if (paths === null) return null;
    const candidates: Candidate[] = [];
    for (const path of paths) {
      if (!isWithin(path, folder)) continue;
      const label = path.slice(folder.length).replace(/^[\\/]+/, "");
      candidates.push({
        path,
        label,
        target: prepareFuzzyTarget(label),
        recent: recentByPath.get(path) ?? null,
      });
    }
    return candidates;
  }, [folder, paths, recentDocuments]);
}

/** Quick open: fuzzy-search the documents of the folder by name and open one. */
export function QuickOpen({
  platform,
  folder,
  recentDocuments,
  onOpenDocument,
  onClose,
}: QuickOpenProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const candidates = useCandidates(platform, folder, recentDocuments);
  const results = useMemo(
    () => (candidates ? rank(candidates, query).slice(0, resultLimit) : []),
    [candidates, query],
  );

  return (
    <FuzzyPickerDialog
      title={t("quickOpen.title")}
      placeholder={t(folder === null ? "quickOpen.placeholderRecent" : "quickOpen.placeholder")}
      query={query}
      onQueryChange={setQuery}
      results={results}
      ready={candidates !== null}
      emptyMessage={t(query.trim() === "" ? "quickOpen.empty" : "quickOpen.noMatches")}
      getKey={(result) => result.path}
      getOptionAttrs={(result) => ({ "data-path": result.label })}
      renderItem={(result) => (
        <>
          <Label result={result} />
          {result.recent !== null && (
            <span className="mint-badge ml-auto">{t("quickOpen.recent")}</span>
          )}
        </>
      )}
      onSelect={(result) => onOpenDocument(result.path)}
      onClose={onClose}
    />
  );
}

/** The file name, then its folder in muted text, with the matched letters emphasised. */
function Label({ result }: { readonly result: Result }) {
  const { label, match } = result;
  const name = baseName(label);
  const nameStart = label.length - name.length;
  return (
    <>
      <span className="shrink-0">
        {highlightFuzzyMatch(label, match.positions, nameStart, label.length)}
      </span>
      {nameStart > 0 && (
        <span className="mint-hint truncate">
          {highlightFuzzyMatch(label, match.positions, 0, Math.max(0, nameStart - 1))}
        </span>
      )}
    </>
  );
}
