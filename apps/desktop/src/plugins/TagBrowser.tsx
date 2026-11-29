import { useMemo, useState } from "react";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import type { FolderViewProps } from "./folder-documents.ts";
import { useFolderProperties } from "./folder-properties.ts";
import { canReadFolder } from "./host.ts";
import { pluginName } from "./Plugins.tsx";

export function TagBrowser(props: FolderViewProps) {
  const { manifest, granted, folder, onOpen } = props;
  const t = useT();
  const { documents, failed } = useFolderProperties(props);
  const [selected, setSelected] = useState("");
  const index = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const { path, properties } of documents ?? []) {
      const values = properties.tags;
      const tags = (Array.isArray(values) ? values : [values])
        .filter((tag): tag is string => typeof tag === "string")
        .map((tag) => tag.trim())
        .filter(Boolean);
      for (const tag of new Set(tags)) {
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
    <aside
      aria-label={pluginName(manifest, t)}
      className="mint-scroll flex h-full w-60 shrink-0 flex-col gap-2 overflow-auto border-r border-(--mint-line) bg-(--mint-sidebar-bg) p-2 text-[13px]"
    >
      <h2 className="mint-pane-title px-2 py-1">{pluginName(manifest, t)}</h2>
      {!granted ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderDenied")}
        </p>
      ) : !folder ? (
        <p className="mint-hint px-2">{t("plugin.needFolder")}</p>
      ) : failed ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderError")}
        </p>
      ) : !documents ? (
        <p className="mint-working px-2">{t("plugin.loadingTags")}</p>
      ) : tags.length === 0 ? (
        <p className="mint-hint px-2">{t("plugin.noTags")}</p>
      ) : (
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
    </aside>
  );
}
