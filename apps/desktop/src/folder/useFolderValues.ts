import { useEffect, useState } from "react";
import type { FolderIndex, FolderValues, Projection } from "./folder-index.ts";

/** Whether a view of the folder has what it shows. */
export type FolderState = "loading" | "error" | "known";

const nothing: FolderValues<never> = { paths: [], values: [] };

/** `project` of every document in the folder, kept up to date; nothing until it is known. */
export function useFolderValues<T>(
  index: FolderIndex | null,
  project: Projection<T>,
): FolderValues<T> & { readonly state: FolderState } {
  const [known, setKnown] = useState<{
    readonly index: FolderIndex;
    readonly result: FolderValues<T> | "error";
  } | null>(null);
  useEffect(
    () => index?.follow(project, (result) => setKnown({ index, result })),
    [index, project],
  );
  // What another folder holds says nothing about this one.
  if (!known || known.index !== index) return { state: "loading", ...nothing };
  if (known.result === "error") return { state: "error", ...nothing };
  return { state: "known", ...known.result };
}
