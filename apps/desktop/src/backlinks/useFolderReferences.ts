import { useMemo } from "react";
import type { FolderIndex } from "../folder/folder-index.ts";
import { useFolderValues } from "../folder/useFolderValues.ts";
import { useDialect } from "../settings/useDialect.ts";
import { folderReferences, linksIn } from "./references.ts";

/** The links to `target`, or every link between the folder's documents; none until known. */
export function useFolderReferences(
  index: FolderIndex | null,
  wikilinks: boolean,
  target?: string,
) {
  const dialect = useDialect(wikilinks);
  const { state, paths, values } = useFolderValues(index, linksIn(dialect));
  const root = index?.root ?? "";
  const links = useMemo(
    () => folderReferences(root, { paths, values }, dialect, target),
    [root, paths, values, dialect, target],
  );
  return { state, links };
}
