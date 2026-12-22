import { markdownTasks } from "@mint/markdown";
import { useMemo } from "react";
import type { IndexedDocument } from "../folder/folder-index.ts";
import { useFolderValues } from "../folder/useFolderValues.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import { useBatches } from "../ui/useBatches.tsx";
import { FolderPluginPane, type FolderViewProps, permittedFolder } from "./FolderPluginPane.tsx";

function documentTasks({ path, text }: IndexedDocument) {
  return markdownTasks(text).map((task) => ({ ...task, path }));
}

export function TaskSummary(props: FolderViewProps) {
  const t = useT();
  const { index, root, open } = permittedFolder(props);
  const { state, values } = useFolderValues(index, documentTasks);
  const tasks = useMemo(() => values.flat(), [values]);
  const { limit, more } = useBatches(tasks.length);
  return (
    <FolderPluginPane
      {...props}
      width="w-72 max-w-[55%]"
      state={state}
      empty={tasks.length === 0}
      needFolderText="tasks.needFolder"
      loadingText="search.searching"
      emptyText="tasks.empty"
    >
      <ul className="flex flex-col gap-0.5">
        {tasks.slice(0, limit).map(({ path, location, checked, label }) => (
          <li key={JSON.stringify([path, location.line])}>
            <button
              type="button"
              className="mint-list-item items-start gap-2 py-1.5"
              onClick={() => open(path, { ...location, lineEndings: "markdown" })}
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
                  {t(checked ? "tasks.completed" : "tasks.todo")} · {relativePath(root, path)}:
                  {location.line}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more}
    </FolderPluginPane>
  );
}
