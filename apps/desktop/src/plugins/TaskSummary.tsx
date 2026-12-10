import { markdownTasks } from "@mint/markdown";
import type { FolderTree } from "../folder/file-tree.ts";
import { useFolderRows } from "../folder/useFolderRows.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import { FolderPluginPane } from "./FolderPluginPane.tsx";
import { type FolderViewProps, useFolderDocuments } from "./folder-documents.ts";
import { canReadFolder } from "./host.ts";

function documentTasks(path: string, source: string) {
  return markdownTasks(source).map((task) => ({ ...task, path }));
}

export function TaskSummary(props: FolderViewProps & { tree: FolderTree | null }) {
  const { folder, manifest, granted, onOpen } = props;
  const t = useT();
  const revision = useFolderRows(granted ? props.tree : null);
  const { documents, failed } = useFolderDocuments(props, documentTasks, revision);
  const tasks = documents?.flat();
  return (
    <FolderPluginPane
      manifest={manifest}
      widthClass="w-72 max-w-[55%]"
      granted={granted}
      folder={folder}
      failed={failed}
      loading={!tasks}
      empty={!tasks?.length}
      needFolderText={t("tasks.needFolder")}
      loadingText={t("search.searching")}
      emptyText={t("tasks.empty")}
    >
      {folder && tasks && (
        <ul className="flex flex-col gap-0.5">
          {tasks.map(({ path, location, checked, label }) => (
            <li key={JSON.stringify([path, location.line])}>
              <button
                type="button"
                className="mint-list-item items-start gap-2 py-1.5"
                onClick={() => {
                  if (canReadFolder(manifest.id))
                    onOpen(path, { ...location, lineEndings: "markdown" });
                }}
              >
                <span
                  className={`mt-0.5 flex size-[15px] shrink-0 items-center justify-center rounded-[4px] border ${
                    checked
                      ? "border-(--mint-accent) bg-(--mint-accent) text-(--mint-bg)"
                      : "border-(--mint-border) bg-(--mint-bg) text-transparent"
                  }`}
                >
                  <Icon name="check" size={11} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block break-words ${checked ? "text-(--mint-muted)" : ""}`}>
                    {label}
                  </span>
                  <small className="mint-hint block break-all">
                    {t(checked ? "tasks.completed" : "tasks.todo")} · {relativePath(folder, path)}:
                    {location.line}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </FolderPluginPane>
  );
}
