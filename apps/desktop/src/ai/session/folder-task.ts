import type { EditorDialect } from "@mint/editor";
import { relativePath } from "../../paths.ts";
import type { Platform } from "../../platform/platform.ts";
import type { TabStore } from "../../tabs/tab-store.ts";
import { type FolderChange, planFolderChanges } from "../folder-changes.ts";
import type { TaskCopyDocument, WritingReply, WritingRequest } from "../writing-sender.ts";

/** The documents of a folder task as they were when it was sent. */
export interface FolderSnapshot {
  readonly root: string;
  /** Every document in the folder, so links to files outside the task still resolve. */
  readonly paths: readonly string[];
  readonly documents: readonly TaskCopyDocument[];
  /** Disk text of documents whose open tab holds unsaved changes. */
  readonly diskBaselines: ReadonlyMap<string, string>;
}

/** Read the chosen documents as the author sees them: open tabs win over the disk. */
export async function readFolder(
  platform: Platform,
  store: TabStore,
  root: string,
  paths: readonly string[],
  chosen: ReadonlySet<string>,
  writesDirectly: boolean,
): Promise<FolderSnapshot> {
  const diskBaselines = new Map<string, string>();
  const openTab = (path: string) => {
    const tab = store.getState().tabs.find((tab) => tab.path === path);
    return tab && { tab, live: store.getText(tab.id) };
  };
  const documents = await Promise.all(
    paths
      .filter((path) => chosen.has(path))
      .map(async (path) => {
        const relative = relativePath(root, path);
        const before = openTab(path)?.live;
        if (!writesDirectly && before != null) return { path: relative, text: before };
        const disk = await platform.readTextFile(path);
        const open = openTab(path);
        if (
          open?.live != null &&
          open.live !== disk &&
          !open.tab.external &&
          store.getDiskBaseline(open.tab.id) === disk
        )
          diskBaselines.set(relative, disk);
        return { path: relative, text: open?.live ?? disk };
      }),
  );
  return { root, paths, documents, diskBaselines };
}

export function proposeFolderChanges(
  folder: FolderSnapshot,
  request: WritingRequest,
  reply: WritingReply,
  dialect: EditorDialect,
): FolderChange[] {
  return planFolderChanges(
    folder.root,
    folder.documents,
    reply.fileChanges ?? [],
    folder.paths,
    dialect,
    request.folderWriteTargets,
    folder.diskBaselines,
  );
}
