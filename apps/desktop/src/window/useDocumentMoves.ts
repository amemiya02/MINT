import { useEffect, useRef, useState } from "react";
import { reasonOf } from "../errors.ts";
import type { FolderTree } from "../folder/file-tree.ts";
import {
  applyMove,
  inverse,
  type MovePreview,
  type MoveStep,
  previewMove,
  validateMovePreview,
} from "../folder/move-links.ts";
import { useT } from "../i18n/index.ts";
import { isWithin, relativePath } from "../paths.ts";
import type { DirectoryEntry, Platform } from "../platform/platform.ts";
import { useDialect } from "../settings/useDialect.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import type { WorkFolder } from "./useWorkFolder.ts";

/** Renaming and moving documents and folders of the open folder, with the links that point to them. */
export function useDocumentMoves(
  platform: Platform,
  store: TabStore,
  { tree, wikilinkIndex }: WorkFolder,
  report: (error: string | null) => void,
  focusEditor: () => void,
) {
  const t = useT();
  const dialect = useDialect(wikilinkIndex !== null);
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [undoable, setUndoable] = useState<MoveStep[] | null>(null);
  const busy = useRef(false);
  const shown = useRef(tree);
  // A preview or an undo belongs to the folder it was made in.
  useEffect(() => {
    shown.current = tree;
    setPreview(null);
    setUndoable(null);
  }, [tree]);

  /** The watcher reports a save a moment later than the user can ask for a move. */
  function readOpenDocumentsAgain(tree: FolderTree) {
    const inFolder = store
      .getState()
      .tabs.flatMap(({ path }) => (path !== null && isWithin(path, tree.root) ? [path] : []));
    tree.index.changed(inFolder);
  }

  async function perform(steps: MoveStep[], undo = false, confirmed?: MovePreview) {
    if (!tree || busy.current) return;
    busy.current = true;
    setPreview(null);
    // Undoing is offered once: if it fails, the documents changed and it would fail again.
    setUndoable(null);
    try {
      const change = async () => {
        if (confirmed) {
          readOpenDocumentsAgain(tree);
          await validateMovePreview(tree.index, confirmed, t);
        }
        await applyMove(
          platform,
          tree,
          steps,
          {
            dirty: (path) => store.getState().tabs.some((tab) => tab.path === path && tab.dirty),
            moved: store.pathRenamed,
          },
          t,
        );
      };
      const touched = steps.flatMap(({ from, to }) => [from, to]);
      await store.changeFiles(touched, change);
      report(null);
      if (!undo) setUndoable(inverse(steps));
    } catch (error) {
      report(reasonOf(error));
    } finally {
      busy.current = false;
      // The dialog or the button that asked for this is gone, and the focus with it.
      if (document.activeElement === document.body) focusEditor();
    }
  }

  /** Move an entry at once if no link is affected, otherwise ask what to do about the links. */
  async function move({ path, kind }: DirectoryEntry, to: string) {
    if (!tree || busy.current) return;
    busy.current = true;
    let planned: MovePreview;
    try {
      readOpenDocumentsAgain(tree);
      planned = await previewMove(tree.index, { from: path, to, kind }, dialect);
    } catch (error) {
      report(reasonOf(error));
      return;
    } finally {
      busy.current = false;
    }
    if (shown.current !== tree) return;
    if (planned.documents.length || planned.unreadable.length) setPreview(planned);
    else await perform([planned.moveOnly]);
  }

  // The steps that undo a move start where it went.
  const moved = undoable?.find((step) => step.from !== step.to);
  return {
    move,
    preview,
    confirm: (steps: MoveStep[], updateLinks: boolean) =>
      void perform(steps, false, updateLinks && preview ? preview : undefined),
    cancel: () => setPreview(null),
    /** The last move, by paths inside the folder, while it can be taken back. */
    done: tree &&
      undoable &&
      moved && {
        from: relativePath(tree.root, moved.to),
        to: relativePath(tree.root, moved.from),
        undo: () => void perform(undoable, true),
        dismiss: () => setUndoable(null),
      },
  };
}

export type DocumentMoves = ReturnType<typeof useDocumentMoves>;
