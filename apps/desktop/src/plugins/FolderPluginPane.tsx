import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import type { PluginManifest } from "./host.ts";
import { pluginName } from "./Plugins.tsx";

export interface FolderPluginPaneProps {
  readonly manifest: PluginManifest;
  readonly widthClass: string;
  readonly granted: boolean;
  readonly folder: string | null | undefined;
  readonly failed: boolean;
  readonly loading: boolean;
  readonly empty: boolean;
  readonly needFolderText: string;
  readonly loadingText: string;
  readonly emptyText: string;
  readonly banner?: ReactNode;
  readonly children: ReactNode;
}

/** Shared sidebar pane shell and 5-state availability gate for folder-level plugins. */
export function FolderPluginPane({
  manifest,
  widthClass,
  granted,
  folder,
  failed,
  loading,
  empty,
  needFolderText,
  loadingText,
  emptyText,
  banner,
  children,
}: FolderPluginPaneProps) {
  const t = useT();
  const title = pluginName(manifest, t);
  return (
    <aside
      aria-label={title}
      className={`mint-scroll flex h-full shrink-0 flex-col gap-2 overflow-auto border-r border-(--mint-line) bg-(--mint-sidebar-bg) p-2 text-[13px] ${widthClass}`}
    >
      <h2 className="mint-pane-title px-2 py-1">{title}</h2>
      {banner}
      {!granted ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderDenied")}
        </p>
      ) : !folder ? (
        <p className="mint-hint px-2">{needFolderText}</p>
      ) : failed ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderError")}
        </p>
      ) : loading ? (
        <p className="mint-working px-2">{loadingText}</p>
      ) : empty ? (
        <p className="mint-hint px-2">{emptyText}</p>
      ) : (
        children
      )}
    </aside>
  );
}
