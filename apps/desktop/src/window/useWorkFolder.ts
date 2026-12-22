import { useCallback, useEffect, useRef, useState } from "react";
import { reasonOf } from "../errors.ts";
import { FolderTree } from "../folder/file-tree.ts";
import { useT } from "../i18n/index.ts";
import { joinPath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { journalTemplate } from "../plugins/host.ts";
import { useSettings } from "../settings/useSettings.ts";
import type { TabStore } from "../tabs/tab-store.ts";

interface Options {
  readonly platform: Platform;
  readonly store: TabStore;
  /** Show why a folder action failed, or clear what an earlier one reported. */
  readonly report: (error: string | null) => void;
  /** `path` is what was asked for; `root` is that folder as stored on disk. */
  readonly onOpened: (root: string, path: string) => void;
}

/** The folder open in this window. Opening another one replaces it. */
export function useWorkFolder({ platform, store, report, onOpened }: Options) {
  const t = useT();
  const { wikilinkFolders } = useSettings().settings;
  const [tree, setTree] = useState<FolderTree | null>(null);
  /** The latest request to open a folder, and the tree on show; older requests are dropped. */
  const latest = useRef<{ request: number; tree: FolderTree | null }>({ request: 0, tree: null });
  const opened = useRef(onOpened);
  opened.current = onOpened;
  useEffect(
    () => () => {
      latest.current.request++;
      latest.current.tree?.dispose();
    },
    [],
  );

  /** Open a folder. Resolves to whether it is the one now on show. */
  const open = useCallback(
    async (path: string): Promise<boolean> => {
      const request = ++latest.current.request;
      let next: FolderTree;
      const current = () => request === latest.current.request;
      report(null);
      try {
        next = await FolderTree.open(platform, path, (error) => {
          if (current()) report(t("error.watch", { path, reason: reasonOf(error) }));
        });
        if (!current()) {
          next.dispose();
          return false;
        }
        latest.current.tree?.dispose();
        latest.current.tree = next;
        setTree(next);
      } catch (error) {
        if (current()) report(t("error.openFolder", { path, reason: reasonOf(error) }));
        return false;
      }
      opened.current(next.root, path);
      return true;
    },
    [platform, report, t],
  );

  const pick = useCallback(async () => {
    const path = await platform.showOpenFolderDialog({ title: t("dialog.openFolder.title") });
    if (path) await open(path);
  }, [platform, t, open]);

  const root = tree?.root ?? null;

  /** Open today's page of a journal plugin, creating it first if there is none. */
  async function openJournal(id: string) {
    const template = journalTemplate(id);
    if (template === undefined) return report(t("journal.denied"));
    if (!root) return report(t("journal.needFolder"));
    const today = new Date();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    const date = `${today.getFullYear()}-${month}-${day}`;
    const path = joinPath(root, `${date}.md`);
    const { request } = latest.current;
    report(null);
    try {
      await platform.ensureDocument(path, template.replaceAll("{{date}}", date));
      if (request === latest.current.request) await store.openDocument(path);
    } catch (error) {
      report(t("journal.failed", { path, reason: reasonOf(error) }));
    }
  }

  return {
    tree,
    root,
    /** The documents of the folder, if wikilinks are enabled in it. */
    wikilinkIndex: tree && wikilinkFolders.includes(tree.root) ? tree.index : null,
    open,
    pick,
    openJournal,
  };
}

export type WorkFolder = ReturnType<typeof useWorkFolder>;
