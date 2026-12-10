import { useMemo, useState } from "react";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import { FolderPluginPane } from "./FolderPluginPane.tsx";
import type { FolderViewProps } from "./folder-documents.ts";
import { tagsOf, useFolderProperties } from "./folder-properties.ts";
import { canReadFolder } from "./host.ts";

export function TagBrowser(props: FolderViewProps) {
  const { manifest, granted, folder, onOpen } = props;
  const t = useT();
  const { documents, failed } = useFolderProperties(props);
  const [selected, setSelected] = useState("");
  const index = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const { path, properties } of documents ?? []) {
      for (const tag of tagsOf(properties.tags)) {
        const matches = result.get(tag);
        if (matches) matches.push(path);
        else result.set(tag, [path]);
      }
    }
    return result;
  }, [documents]);
  const tags = [...index.keys()].sort((a, b) => a.localeCompare(b));
  const current = selected || tags[0] || "";
  return (
    <FolderPluginPane
      manifest={manifest}
      widthClass="w-60"
      granted={granted}
      folder={folder}
      failed={failed}
      loading={!documents}
      empty={tags.length === 0}
      needFolderText={t("plugin.needFolder")}
      loadingText={t("plugin.loadingTags")}
      emptyText={t("plugin.noTags")}
    >
      {folder && (
        <>
          <div className="flex items-center gap-2 px-2">
            <label className="mint-label flex min-w-0 flex-1 items-center gap-2">
              {t("plugin.tag")}{" "}
              <select
                className="mint-field min-w-0 flex-1 font-normal"
                value={current}
                onChange={(e) => setSelected(e.target.value)}
              >
                {tags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>
            <span className="mint-badge">{index.get(current)?.length ?? 0}</span>
          </div>
          {index.get(current)?.map((path) => (
            <button
              type="button"
              key={path}
              className="mint-list-item"
              onClick={() => {
                if (canReadFolder(manifest.id)) onOpen(path);
              }}
            >
              <Icon name="file" size={14} className="shrink-0 text-(--mint-muted)" />
              <span className="min-w-0 break-all">{relativePath(folder, path)}</span>
            </button>
          ))}
        </>
      )}
    </FolderPluginPane>
  );
}
