import type { MintEditor } from "@mint/editor";
import { lazy, Suspense } from "react";
import { Bookmarks } from "../folder/Bookmarks.tsx";
import { Sidebar } from "../folder/Sidebar.tsx";
import type { Platform } from "../platform/platform.ts";
import { FolderSearch } from "../search/FolderSearch.tsx";
import type { TabStore } from "../tabs/tab-store.ts";
import { HidePane } from "../ui/Pane.tsx";
import type { DocumentMoves } from "./useDocumentMoves.ts";
import type { SidePaneState } from "./useSidePane.ts";
import type { WorkFolder } from "./useWorkFolder.ts";

const Backlinks = lazy(() =>
  import("../backlinks/Backlinks.tsx").then((m) => ({ default: m.Backlinks })),
);
const pluginPanes = {
  graph: lazy(() =>
    import("../plugins/RelationshipGraph.tsx").then((m) => ({ default: m.RelationshipGraph })),
  ),
  properties: lazy(() =>
    import("../plugins/PropertyTable.tsx").then((m) => ({ default: m.PropertyTable })),
  ),
  kanban: lazy(() =>
    import("../plugins/KanbanBoard.tsx").then((m) => ({ default: m.KanbanBoard })),
  ),
  tags: lazy(() => import("../plugins/TagBrowser.tsx").then((m) => ({ default: m.TagBrowser }))),
  tasks: lazy(() => import("../plugins/TaskSummary.tsx").then((m) => ({ default: m.TaskSummary }))),
};

interface SidePaneProps {
  readonly platform: Platform;
  readonly store: TabStore;
  readonly pane: SidePaneState;
  readonly folder: WorkFolder;
  readonly moves: DocumentMoves;
  readonly editor: MintEditor | null;
  /** The document in the active tab: its name, and its path once it has one. */
  readonly documentName: string | null;
  readonly documentPath: string | null;
  readonly report: (error: string | null) => void;
}

/** The pane beside the editor, showing the tool chosen in the navigation rail. */
export function SidePane(props: SidePaneProps) {
  const { platform, store, pane, folder, moves, editor, documentPath } = props;
  const wikilinks = folder.wikilinkIndex !== null;
  return (
    <HidePane value={pane.hide}>
      <Suspense fallback={null}>{content()}</Suspense>
    </HidePane>
  );

  function content() {
    if (pane.tool === null) return null;
    if (pane.searchRequest !== null)
      return (
        <FolderSearch
          platform={platform}
          folder={folder.root}
          editor={editor}
          documentName={props.documentName}
          request={pane.searchRequest}
          onOpenDocument={(path, select) => void store.openDocument(path, select)}
          onClose={pane.closeSearch}
        />
      );
    if (pane.tool === "bookmarks")
      return (
        <Bookmarks activePath={documentPath} onOpen={(path) => void store.openDocument(path)} />
      );
    if (pane.tool === "backlinks")
      return (
        <Backlinks
          key={JSON.stringify([folder.root, documentPath])}
          tree={folder.tree}
          wikilinks={wikilinks}
          targetPath={documentPath}
          onOpen={(link) => void store.openDocument(link.sourcePath, { citation: link })}
        />
      );
    if (pane.plugin) {
      const { manifest, grants } = pane.plugin;
      const PluginPane = pluginPanes[manifest.sidebar ?? "tags"];
      const granted = grants.includes("folder.read");
      return (
        <PluginPane
          key={JSON.stringify([manifest.id, folder.root, granted])}
          manifest={manifest}
          granted={granted}
          tree={folder.tree}
          wikilinks={wikilinks}
          onOpen={(path, location) => void store.openDocument(path, location)}
        />
      );
    }
    if (pane.tool !== "files" && pane.tool !== "outline") return null;
    return (
      <Sidebar
        tree={folder.tree}
        view={pane.tool}
        onOpenFolder={() => void folder.pick()}
        editor={editor}
        activePath={documentPath}
        onOpenDocument={(path) => void store.openDocument(path)}
        onMove={moves.move}
        onRenamed={(from, to) => store.pathRenamed(from, to)}
        onTrashed={(path) => store.pathTrashed(path)}
        onError={props.report}
      />
    );
  }
}
