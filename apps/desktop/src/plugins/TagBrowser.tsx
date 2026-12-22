import { useMemo, useState } from "react";
import { useFolderValues } from "../folder/useFolderValues.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import { useBatches } from "../ui/useBatches.tsx";
import { FolderPluginPane, type FolderViewProps, permittedFolder } from "./FolderPluginPane.tsx";
import { documentProperties, tagsOf } from "./folder-properties.ts";

export function TagBrowser(props: FolderViewProps) {
  const t = useT();
  const { index: folder, root, open } = permittedFolder(props);
  const { state, values } = useFolderValues(folder, documentProperties);
  const [selected, setSelected] = useState("");
  const index = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const { path, properties } of values) {
      for (const tag of tagsOf(properties.tags)) {
        const matches = result.get(tag);
        if (matches) matches.push(path);
        else result.set(tag, [path]);
      }
    }
    return result;
  }, [values]);
  const tags = useMemo(() => [...index.keys()].sort((a, b) => a.localeCompare(b)), [index]);
  const current = index.has(selected) ? selected : (tags[0] ?? "");
  const paths = index.get(current) ?? [];
  const { limit, more } = useBatches(paths.length, { list: current });
  return (
    <FolderPluginPane
      {...props}
      width="w-60"
      state={state}
      empty={tags.length === 0}
      needFolderText="plugin.needFolder"
      loadingText="plugin.loadingTags"
      emptyText="plugin.noTags"
    >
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
        <span className="mint-badge">{paths.length}</span>
      </div>
      {paths.slice(0, limit).map((path) => (
        <button type="button" key={path} className="mint-list-item" onClick={() => open(path)}>
          <Icon name="file" size={14} className="shrink-0 text-(--mint-muted)" />
          <span className="min-w-0 break-all">{relativePath(root, path)}</span>
        </button>
      ))}
      {more}
    </FolderPluginPane>
  );
}
