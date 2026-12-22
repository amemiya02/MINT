import { documentReferences, type EditorDialect, type MintEditor } from "@mint/editor";
import { indexWikilinks } from "../folder/wikilinks.ts";
import { isAbsolutePath, isDocumentPath, joinPath, resolveFrom } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import { selectionEdits } from "./selection-edits.ts";
import { mapReviewRanges } from "./session/review-ranges.ts";
import type { TaskCopyChange, TaskCopyDocument } from "./writing-sender.ts";

export type FolderChange = TaskCopyChange & {
  readonly before?: string;
  readonly diskBefore?: string;
  readonly requires: readonly string[];
  readonly status: "preview" | "applied" | "discarded" | "outside" | "reverted" | "kept";
  readonly result?: "failed" | "conflict" | "deferred";
  readonly current?: string;
  readonly undoResult?: "failed" | "conflict" | "deferred";
};

export function isFolderDocumentPath(path: string) {
  return (
    isDocumentPath(path) &&
    !/[<>:"\\|?*\p{Cc}]/u.test(path) &&
    path.split("/").every((part) => part && !part.startsWith(".") && !/[. ]$/.test(part))
  );
}

export function planFolderChanges(
  root: string,
  documents: readonly TaskCopyDocument[],
  changes: readonly TaskCopyChange[],
  availablePaths: readonly string[],
  dialect: EditorDialect,
  writeTargets?: readonly string[],
  diskBaselines?: ReadonlyMap<string, string>,
): FolderChange[] {
  const originals = new Map(documents.map(({ path, text }) => [path, text]));
  const knownPaths = new Set(availablePaths);
  const destinations = new Set<string>();
  const sources = new Set<string>();
  const authorized = writeTargets && new Set(writeTargets);
  const proposals: FolderChange[] = [];
  for (const change of changes) {
    if (
      typeof change?.path !== "string" ||
      typeof change.text !== "string" ||
      (change.from !== undefined && typeof change.from !== "string")
    )
      continue;
    const { path, from, text } = change;
    const before = originals.get(from ?? path);
    if (
      !isFolderDocumentPath(path) ||
      (authorized && (!authorized.has(path) || (from !== undefined && !authorized.has(from)))) ||
      (from !== undefined && (!originals.has(from) || from === path || originals.has(path))) ||
      destinations.has(path) ||
      sources.has(from ?? path) ||
      (before === undefined && knownPaths.has(joinPath(root, path)))
    ) {
      proposals.push({ path, from, text: "", requires: [], status: "outside" });
      continue;
    }
    destinations.add(path);
    sources.add(from ?? path);
    const after = before === undefined ? text : preserveSource(before, text);
    if (from !== undefined || before !== after)
      proposals.push({
        path,
        from,
        text: after,
        before,
        diskBefore: diskBaselines?.get(from ?? path),
        requires: [],
        status: "preview",
      });
  }

  const newPaths = new Map(
    proposals
      .filter(({ path, before, from, status }) =>
        status === "outside"
          ? authorized && isFolderDocumentPath(path) && !knownPaths.has(joinPath(root, path))
          : before === undefined || from !== undefined,
      )
      .map(({ path }) => [joinPath(root, path), path]),
  );
  if (!newPaths.size) return proposals;
  const movedPaths = new Set(
    proposals.flatMap(({ status, from }) =>
      status === "preview" && from ? [joinPath(root, from)] : [],
    ),
  );
  const wiki = indexWikilinks(root, [
    ...availablePaths.filter((path) => !movedPaths.has(path)),
    ...newPaths.keys(),
  ]);
  return proposals.map((change) => {
    if (change.status === "outside") return change;
    const requires = new Set<string>();
    const source = joinPath(root, change.path);
    for (const { target } of documentReferences(change.text, dialect)) {
      if (!target.path) continue;
      const resolved = target.wikilink
        ? wiki(source, target.path)
        : isAbsolutePath(target.path)
          ? []
          : [resolveFrom(source, target.path)];
      const destination = resolved.length === 1 && resolved[0];
      const dependency = destination && newPaths.get(destination);
      if (dependency && dependency !== change.path) requires.add(dependency);
    }
    return { ...change, requires: [...requires].sort() };
  });
}

/** Keep the manuscript's BOM and line endings in unchanged passages. */
function preserveSource(before: string, text: string) {
  if (before === text) return before;
  const proposed =
    before.startsWith("\uFEFF") && !text.startsWith("\uFEFF") ? `\uFEFF${text}` : text;
  const parts: string[] = [];
  let end = 0;
  for (const { from, to, after } of selectionEdits(before, proposed)) {
    parts.push(before.slice(end, from), after);
    end = to;
  }
  return parts.join("") + before.slice(end);
}

export type FolderChangeProblem = "failed" | "conflict" | "saveFirst" | "missingDependency";

/**
 * Write one change the author accepted, unless its links or its original text are gone. Edits of
 * an open manuscript go through its editor and are saved the way the author saves.
 */
export async function applyFolderChange(
  platform: Platform,
  store: TabStore,
  root: string,
  { path, from, before, text, requires }: FolderChange,
): Promise<"applied" | FolderChangeProblem> {
  try {
    await Promise.all(requires.map((path) => platform.readTextFile(joinPath(root, path))));
  } catch {
    return "missingDependency";
  }
  const to = joinPath(root, path);
  const source = joinPath(root, from ?? path);
  const open = () => store.getState().tabs.find((tab) => tab.path === source);
  const tab = open();
  try {
    if (before !== undefined && tab) {
      const live = (await store.refreshDisk(tab.id)) ? open() : undefined;
      const editor = live && store.editor(live.id);
      if (editor?.getText() !== before) return "conflict";
      if (from === undefined) {
        replaceFolderText(editor, before, text);
        return "applied";
      }
      if (live?.dirty) return "saveFirst";
    }
    return await store.changeFiles([source], async () => {
      await platform.applyFolderDocumentEdit(root, { from: source, to, before, after: text });
      if (from !== undefined) store.pathRenamed(source, to);
      return "applied" as const;
    });
  } catch {
    return "failed";
  }
}

export interface FolderMutation {
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly before?: string;
  readonly after?: string;
}

type FolderCheckpoint = (
  changes: readonly FolderChange[],
  mutation: FolderMutation,
) => Promise<void>;

/** Execute only pending authorized changes, each after the files it links to. */
export async function writeFolderBatch(
  platform: Platform,
  store: TabStore,
  root: string,
  proposals: readonly FolderChange[],
  signal?: AbortSignal,
  checkpoint?: FolderCheckpoint,
): Promise<FolderChange[]> {
  const changes = [...proposals];
  const pending = new Set(changes.filter(({ status }) => status === "preview"));
  while (!signal?.aborted) {
    const applied = new Set(
      changes.filter(({ status }) => status === "applied").map(({ path }) => path),
    );
    const change = [...pending].find(({ requires }) => requires.every((path) => applied.has(path)));
    if (!change) break;
    pending.delete(change);
    const index = changes.indexOf(change);
    const { path, from, before, text } = change;
    const source = joinPath(root, from ?? path);
    try {
      const dependencies = await Promise.allSettled(
        change.requires.map((target) => platform.readTextFile(joinPath(root, target))),
      );
      if (dependencies.some(({ status }) => status === "rejected")) {
        changes[index] = { ...change, result: "deferred" };
        continue;
      }
      const disk = before === undefined ? undefined : await platform.readTextFile(source);
      const tab = store.getState().tabs.find(({ path }) => path === source);
      const live = tab && store.getText(tab.id);
      if (
        before !== undefined &&
        ((disk !== before && (live !== before || disk !== change.diskBefore)) ||
          (live != null && live !== before) ||
          (live == null && tab?.dirty))
      ) {
        changes[index] = { ...change, result: "conflict", current: live ?? disk };
        continue;
      }
      if (signal?.aborted) break;
      const edit = { from: source, to: joinPath(root, path), before: disk, after: text };
      await checkpoint?.(changes, { ...edit, index });
      if (signal?.aborted) break;
      const written = await store.writeFolderEdit(root, edit, (editor) => {
        if (before === undefined || editor.getText() !== before) return false;
        replaceFolderText(editor, before, text);
        return true;
      });
      changes[index] = written
        ? { ...change, status: "applied", result: undefined, current: undefined }
        : { ...change, result: "conflict" };
    } catch {
      changes[index] = { ...change, result: "failed" };
    }
  }
  if (signal?.aborted) return changes;
  return changes.map((change) =>
    pending.has(change) ? { ...change, result: "deferred" } : change,
  );
}

function replaceFolderText(editor: MintEditor, before: string, after: string) {
  editor.replaceRanges(
    selectionEdits(before, after).map(({ from, to, after }) => ({ from, to, text: after })),
    { lineEndings: "preserve" },
  );
}

/** Revert backlinks before their destinations. Failed or kept backlinks still hold them. */
export async function revertFolderBatch(
  platform: Platform,
  store: TabStore,
  root: string,
  proposals: readonly FolderChange[],
  position?: number,
  checkpoint?: FolderCheckpoint,
): Promise<FolderChange[]> {
  const changes = [...proposals];
  const pending = new Set(
    changes.filter(
      ({ status }, index) => status === "applied" && (position === undefined || index === position),
    ),
  );
  while (true) {
    const held = new Set(
      changes.flatMap(({ status, requires }) =>
        status === "applied" || status === "kept" ? requires : [],
      ),
    );
    const change = [...pending].find(({ path }) => !held.has(path));
    if (!change) break;
    pending.delete(change);
    const index = changes.indexOf(change);
    changes[index] = await revertFolderChange(platform, store, root, change, (edit) =>
      checkpoint?.(changes, { ...edit, index }),
    );
  }
  return changes.map((change) =>
    pending.has(change) ? { ...change, undoResult: "deferred" } : change,
  );
}

async function revertFolderChange(
  platform: Platform,
  store: TabStore,
  root: string,
  change: FolderChange,
  checkpoint: (edit: Omit<FolderMutation, "index">) => Promise<void> | undefined,
): Promise<FolderChange> {
  const { path, from, before, text } = change;
  const source = joinPath(root, path);
  try {
    const disk = await platform.readTextFile(source);
    const tab = store.getState().tabs.find(({ path }) => path === source);
    const live = tab && store.getText(tab.id);
    const current = live ?? disk;
    if (
      tab?.external ||
      (live == null && tab?.dirty) ||
      (before === undefined && (disk !== text || current !== text))
    )
      return { ...change, undoResult: "conflict", current };
    const diskAfter = before === undefined ? undefined : reverseDocumentEdit(text, before, disk);
    const liveAfter =
      before === undefined
        ? undefined
        : current === disk
          ? diskAfter
          : reverseDocumentEdit(text, before, current);
    if (diskAfter === null || liveAfter === null)
      return { ...change, undoResult: "conflict", current: diskAfter === null ? disk : current };
    const edit = { from: source, to: joinPath(root, from ?? path), before: disk, after: diskAfter };
    await checkpoint(edit);
    const reverted = await store.writeFolderEdit(root, edit, (editor) => {
      if (editor.getText() !== current) return false;
      if (liveAfter !== undefined) replaceFolderText(editor, current, liveAfter);
      return true;
    });
    return reverted
      ? { ...change, status: "reverted", undoResult: undefined, current: undefined }
      : { ...change, undoResult: "conflict", current };
  } catch {
    return { ...change, undoResult: "failed", current: undefined };
  }
}

/** Use the saved before/after and only reverse spans whose applied text is still present. */
function reverseDocumentEdit(applied: string, original: string, current: string) {
  if (current === applied) return original;
  const mapper = mapReviewRanges(applied, current);
  const parts: string[] = [];
  let end = 0;
  for (const { from, to, start, end: replacementEnd } of mapReviewRanges(applied, original)
    .changes) {
    const range = mapper.range({ from, to, located: true });
    if (
      !range.located ||
      range.from < end ||
      current.slice(range.from, range.to) !== applied.slice(from, to)
    )
      return null;
    parts.push(current.slice(end, range.from), original.slice(start, replacementEnd));
    end = range.to;
  }
  return parts.join("") + current.slice(end);
}
