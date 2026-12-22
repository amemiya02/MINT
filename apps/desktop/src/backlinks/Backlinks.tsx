import type { FolderTree } from "../folder/file-tree.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { ErrorNotice } from "../ui/controls.tsx";
import { Pane, PaneBody } from "../ui/Pane.tsx";
import { useBatches } from "../ui/useBatches.tsx";
import type { FolderReference } from "./references.ts";
import { useFolderReferences } from "./useFolderReferences.ts";

export function Backlinks({
  tree,
  wikilinks,
  targetPath,
  onOpen,
}: {
  readonly tree: FolderTree | null;
  readonly wikilinks: boolean;
  readonly targetPath: string | null;
  readonly onOpen: (link: FolderReference) => void;
}) {
  const t = useT();
  const { state, links } = useFolderReferences(
    tree && targetPath ? tree.index : null,
    wikilinks,
    targetPath ?? undefined,
  );
  const { limit, more } = useBatches(links.length, { list: targetPath });
  return (
    <Pane title={t("backlinks.label")}>
      <PaneBody>
        {!tree || !targetPath ? (
          <p className="mint-hint px-1">{t("backlinks.needDocument")}</p>
        ) : state === "error" ? (
          <ErrorNotice message="plugin.folderError" />
        ) : state === "loading" ? (
          <p className="mint-working px-1">{t("search.searching")}</p>
        ) : !links.length ? (
          <p className="mint-hint px-1">{t("backlinks.empty")}</p>
        ) : (
          <div className="flex flex-col gap-0.5">
            {links.slice(0, limit).map((link) => (
              <button
                type="button"
                key={JSON.stringify([link.sourcePath, link.from])}
                onClick={() => onOpen(link)}
                className="mint-list-item shrink-0 flex-col items-start gap-0 py-1"
              >
                <span className="block text-[12.5px] font-medium break-words">
                  {relativePath(tree.root, link.sourcePath)} · {link.line}:{link.column}
                </span>
                <span className="mint-hint">{link.context}</span>
              </button>
            ))}
            {more}
          </div>
        )}
      </PaneBody>
    </Pane>
  );
}
