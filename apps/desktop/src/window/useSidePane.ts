import { useEffect, useState } from "react";
import type { SidebarTool } from "../folder/Sidebar.tsx";
import { useInstallations } from "../plugins/Plugins.tsx";

/** Which tool the pane beside the editor shows, if any. */
export function useSidePane(focusEditor: () => void) {
  /** The tool to come back to when the pane is shown again. */
  const [lastTool, setLastTool] = useState<Exclude<SidebarTool, "search">>("outline");
  const [visible, setVisible] = useState(false);
  /** While folder search shows (in place of the last tool), how many times it was invoked. */
  const [search, setSearch] = useState<number | null>(null);
  const plugins = useInstallations().filter((i) => i.enabled && "sidebar" in i.manifest);
  const plugin = plugins.find((i) => lastTool === `plugin:${i.manifest.id}`);

  const removed = lastTool.startsWith("plugin:") && !plugin;
  useEffect(() => {
    if (!removed) return;
    setLastTool("files");
    setVisible(false);
  }, [removed]);

  const tool: SidebarTool | null = search !== null ? "search" : visible ? lastTool : null;

  function show(next: SidebarTool) {
    if (next === "search") {
      setSearch((request) => (request ?? 0) + 1);
      return;
    }
    setSearch(null);
    setLastTool(next);
    setVisible(true);
  }
  function hide() {
    setSearch(null);
    setVisible(false);
    focusEditor();
  }

  return {
    tool,
    /** The plugin whose pane is showing. */
    plugin: tool === lastTool ? plugin : undefined,
    plugins,
    searchRequest: search,
    show,
    hide,
    closeSearch() {
      setSearch(null);
      focusEditor();
    },
    /** Show a tool, or hide the pane if it is already showing it. */
    toggle: (next: SidebarTool) => (next === tool ? hide() : show(next)),
    /** Hide the pane, or bring back the tool it last showed. */
    toggleVisible: () => (tool === null ? setVisible(true) : hide()),
  };
}

export type SidePaneState = ReturnType<typeof useSidePane>;
