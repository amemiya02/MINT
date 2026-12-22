import type { MintEditor } from "@mint/editor";
import { useT } from "../i18n/index.ts";
import { Outline } from "../outline/Outline.tsx";
import { pluginIcon } from "../plugins/Plugins.tsx";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { IconButton } from "../ui/IconButton.tsx";
import { Pane } from "../ui/Pane.tsx";
import { FileTree, type FileTreeProps } from "./FileTree.tsx";
import type { FolderTree } from "./file-tree.ts";

export type SidebarView = "files" | "outline";

export type SidebarTool = SidebarView | "bookmarks" | "backlinks" | "search" | `plugin:${string}`;

export function NavigationRail({
  active,
  onToggle,
  plugins,
}: {
  readonly active: SidebarTool | null;
  readonly plugins: readonly { id: string; label: string }[];
  readonly onToggle: (tool: SidebarTool) => void;
}) {
  const t = useT();
  const tools = [
    { view: "files", label: t("sidebar.files"), icon: "folder" },
    { view: "search", label: t("search.label"), icon: "search" },
    { view: "backlinks", label: t("backlinks.label"), icon: "backlinks" },
    { view: "bookmarks", label: t("bookmarks.label"), icon: "bookmark" },
    { view: "outline", label: t("sidebar.outline"), icon: "outline" },
  ] as const;
  return (
    <nav
      aria-label={t("sidebar.tools")}
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-(--mint-line) bg-(--mint-sidebar-bg) py-2"
    >
      {[
        ...tools,
        ...plugins.map(({ id, label }) => ({
          view: `plugin:${id}` as const,
          label,
          icon: pluginIcon(id),
        })),
      ].map(({ view, label, icon }) => (
        <IconButton
          key={view}
          label={label}
          pressed={active === view}
          onClick={() => onToggle(view)}
          className={`relative size-8 ${
            active === view
              ? "before:absolute before:top-1.5 before:bottom-1.5 before:-left-1.5 before:w-[2.5px] before:rounded-r-full before:bg-(--mint-accent)"
              : ""
          }`}
        >
          <Icon name={icon} size={16} />
        </IconButton>
      ))}
    </nav>
  );
}

export interface SidebarProps extends Omit<FileTreeProps, "tree"> {
  readonly tree: FolderTree | null;
  readonly view: SidebarView;
  readonly editor: MintEditor | null;
  readonly onOpenFolder: () => void;
}

export function Sidebar(props: SidebarProps) {
  const { tree, editor, view, onOpenFolder, ...fileTreeProps } = props;
  const t = useT();
  return (
    <Pane
      label={t("sidebar.label")}
      title={t(view === "files" ? "sidebar.files" : "sidebar.outline")}
    >
      {view === "outline" ? (
        <Outline editor={editor} />
      ) : tree ? (
        <FileTree key={tree.root} tree={tree} {...fileTreeProps} />
      ) : (
        <Button className="m-2 self-start" onClick={onOpenFolder}>
          {t("welcome.openFolder")}
        </Button>
      )}
    </Pane>
  );
}
