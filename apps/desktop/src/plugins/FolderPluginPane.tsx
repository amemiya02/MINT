import type { ReactNode } from "react";
import type { FolderTree } from "../folder/file-tree.ts";
import type { FolderState } from "../folder/useFolderValues.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import type { DocumentLocation } from "../tabs/tab-store.ts";
import { ErrorNotice } from "../ui/controls.tsx";
import { Pane, PaneBody } from "../ui/Pane.tsx";
import { canReadFolder, type PluginManifest } from "./host.ts";
import { pluginName } from "./Plugins.tsx";

/** What every folder-level plugin gets from the window. */
export interface FolderViewProps {
  readonly manifest: PluginManifest;
  /** Whether the user lets the plugin read the folder. */
  readonly granted: boolean;
  readonly tree: FolderTree | null;
  readonly onOpen: (path: string, location?: DocumentLocation) => void;
}

/** The part of the window a plugin may use: the documents to read, and opening one of them. */
export function permittedFolder({ manifest, granted, tree, onOpen }: FolderViewProps) {
  const open: typeof onOpen = (path, location) => {
    if (canReadFolder(manifest.id)) onOpen(path, location);
  };
  return { index: granted && tree ? tree.index : null, root: tree?.root ?? "", open };
}

/** The pane of a folder-level plugin, which says why there is nothing to show if there is not. */
export function FolderPluginPane({
  manifest,
  granted,
  tree,
  width,
  state,
  empty,
  needFolderText,
  loadingText,
  emptyText,
  banner,
  children,
}: Omit<FolderViewProps, "onOpen"> & {
  readonly width: string;
  readonly state: FolderState;
  /** Whether the folder holds nothing for this plugin. */
  readonly empty: boolean;
  readonly needFolderText: MessageKey;
  readonly loadingText: MessageKey;
  readonly emptyText: MessageKey;
  /** A notice above what the pane shows. */
  readonly banner?: ReactNode;
  readonly children: ReactNode;
}) {
  const t = useT();
  const problem = !granted
    ? "plugin.folderDenied"
    : tree && state === "error" && "plugin.folderError";
  return (
    <Pane title={pluginName(manifest, t)} width={width}>
      {granted && banner}
      <PaneBody>
        {problem ? (
          <ErrorNotice message={problem} />
        ) : !tree ? (
          <p className="mint-hint px-2">{t(needFolderText)}</p>
        ) : state === "loading" ? (
          <p className="mint-working px-2">{t(loadingText)}</p>
        ) : empty ? (
          <p className="mint-hint px-2">{t(emptyText)}</p>
        ) : (
          children
        )}
      </PaneBody>
    </Pane>
  );
}
