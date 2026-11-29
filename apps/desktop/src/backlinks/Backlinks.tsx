import type { FolderTree } from "../folder/file-tree.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import type { FolderReference } from "./references.ts";
import { useFolderReferences } from "./useFolderReferences.ts";

export function Backlinks({
  platform,
  tree,
  wikilinks,
  targetPath,
  onOpen,
}: {
  platform: Platform;
  wikilinks: boolean;
  tree: FolderTree | null;
  targetPath: string | null;
  onOpen: (link: FolderReference) => void;
}) {
  const t = useT();
  const folder = tree?.root ?? null;
  const results = useFolderReferences(
    platform,
    targetPath ? tree : null,
    wikilinks,
    targetPath ?? undefined,
  );
  return (
    <aside
      aria-label={t("backlinks.label")}
      className="flex h-full w-60 shrink-0 flex-col border-r border-(--mint-line) bg-(--mint-sidebar-bg) text-[13px]"
    >
      <h2 className="mint-pane-title flex h-8 shrink-0 items-center border-b border-(--mint-line) px-3">
        {t("backlinks.label")}
      </h2>
      <div className="mint-scroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto p-1">
        {!folder || !targetPath ? (
          <p className="mint-hint px-2 py-1">{t("backlinks.needDocument")}</p>
        ) : results === "error" ? (
          <p role="alert" className="mint-notice mint-notice-error m-1">
            {t("plugin.folderError")}
          </p>
        ) : !results ? (
          <p className="mint-working px-2 py-1">{t("search.searching")}</p>
        ) : !results.length ? (
          <p className="mint-hint px-2 py-1">{t("backlinks.empty")}</p>
        ) : (
          results.map((link) => (
            <button
              type="button"
              key={JSON.stringify([link.sourcePath, link.from])}
              onClick={() => onOpen(link)}
              className="mint-list-item shrink-0 flex-col items-start gap-0 py-1"
            >
              <span className="block text-[12.5px] font-medium break-words">
                {relativePath(folder, link.sourcePath)} · {link.line}:{link.column}
              </span>
              <span className="mint-hint">{link.context}</span>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}
