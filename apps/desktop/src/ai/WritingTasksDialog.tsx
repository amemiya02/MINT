import { useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { baseName } from "../paths.ts";
import { Button, CloseButton, ErrorNotice, Working } from "../ui/controls.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { useAction } from "./useAction.ts";
import { announceChange, savedTasks, useLoaded, watchChanges } from "./useLoaded.ts";
import { type WritingTask, writingTaskDecisionLabel } from "./WritingTasks.tsx";
import {
  hasProposedEdits,
  openDecisions,
  openWritingReviews,
  type SavedWritingTask,
  type WritingTaskOpenResult,
  type WritingTasksPlatform,
  writeTaskCheckpoint,
  writingTaskWrites,
} from "./writing-tasks.ts";

export function WritingTasksDialog({
  tasks,
  liveTasks,
  path,
  currentTabIds,
  mode,
  onScopeChange,
  onClose,
  onOpen,
  onDelete,
}: {
  readonly tasks: WritingTasksPlatform;
  readonly liveTasks: ReadonlyMap<string, WritingTask>;
  readonly path: string | null;
  readonly currentTabIds: ReadonlySet<number>;
  readonly mode: "current" | "all" | "review";
  readonly onScopeChange: (all: boolean) => void;
  readonly onClose: () => void;
  readonly onOpen: (task: SavedWritingTask | WritingTask) => Promise<WritingTaskOpenResult>;
  readonly onDelete: (id: string) => void;
}) {
  const t = useT();
  const all = mode === "all";
  const reviewing = mode === "review";
  const heading = t(
    reviewing ? "writing.review.title" : all ? "writing.tasks.all" : "writing.tasks",
  );
  const { props, close } = useModalDialog(onClose);
  const { value: loaded, failed } = useLoaded(
    () =>
      writingTaskWrites(tasks)
        .then(() => tasks.list(path, all || reviewing))
        .then((items) => ({
          mode,
          items: items
            .filter((task) => !reviewing || (task.path === path && hasProposedEdits(task)))
            .sort((a, b) => b.updatedAt - a.updatedAt),
        })),
    [tasks, path, all, reviewing],
    watchChanges(savedTasks),
  );
  // What was listed for this document says nothing about the others.
  const entries = loaded?.mode === mode ? loaded.items : undefined;
  const opening = useAction<MessageKey>();
  const deleting = useAction();
  const busy = opening.busy || deleting.busy;
  const [confirm, setConfirm] = useState<string | null>(null);

  const reviews = openWritingReviews(tasks);
  const saved = new Map(
    (entries ?? [])
      .filter((task) => {
        if (all) return true;
        const review = reviews.get(task.id);
        const tabId = liveTasks.get(task.id)?.tabId ?? review?.tabId;
        return (
          (reviewing || !task.folder) &&
          (path !== null || (tabId !== undefined && currentTabIds.has(tabId)))
        );
      })
      .map((task) => [task.id, task]),
  );
  const live = [...liveTasks].filter(([id, task]) =>
    reviewing ? saved.has(id) : all || (!task.folder && currentTabIds.has(task.tabId)),
  );
  const rowIds = new Set([...live.map(([id]) => id), ...saved.keys()]);

  const failure = reviewing ? "writing.review.fileOpenFailed" : "writing.tasks.openFailed";
  const open = (task: SavedWritingTask | WritingTask) =>
    opening.run(
      async () => {
        const result = await onOpen(task);
        if (result === true) close();
        else throw result;
      },
      (result) => (result === "temporary" ? "writing.temporary.closeBeforeOpening" : failure),
    );

  const remove = (id: string) =>
    deleting.run(
      async () => {
        if (openWritingReviews(tasks).get(id)?.busy) throw "busy";
        await writeTaskCheckpoint(tasks, () => tasks.remove(id));
        announceChange(savedTasks);
        setConfirm(null);
        onDelete(id);
      },
      () => true,
    );

  return (
    <dialog
      {...props}
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        if (confirm) {
          event.preventDefault();
          setConfirm(null);
        } else props.onCancel(event);
      }}
      aria-label={heading}
      className="mint-dialog mint-scroll m-auto max-h-[80vh] w-[min(34rem,90vw)] overflow-auto p-0 text-[13px]"
    >
      <header className="sticky top-0 z-10 flex items-center gap-1 bg-(--mint-raised) py-2.5 ps-5 pe-2.5">
        <h2 className="mint-dialog-title me-auto">{heading}</h2>
        {!reviewing && (!all || currentTabIds.size > 0) && (
          <Button
            className="mint-btn-ghost mint-btn-sm"
            disabled={busy}
            onClick={() => {
              setConfirm(null);
              opening.setProblem(null);
              onScopeChange(!all);
            }}
          >
            {t(all ? "writing.tasks.current" : "writing.tasks.all")}
          </Button>
        )}
        <CloseButton disabled={busy} onClick={close} />
      </header>
      <div className="space-y-2 px-5 pb-5">
        <ErrorNotice message={opening.problem} />
        {failed && <ErrorNotice message="writing.tasks.loadFailed" />}
        {!failed && !entries && <Working message="writing.tasks.loading" />}
        {!!entries && !rowIds.size && (
          <p className="py-8 text-center text-(--mint-muted)">
            {t(
              reviewing
                ? "writing.review.noSaved"
                : all
                  ? "writing.tasks.allEmpty"
                  : "writing.tasks.empty",
            )}
          </p>
        )}
        {rowIds.size > 0 && (
          <ul className="mint-group">
            {[...rowIds].map((id) => {
              const record = saved.get(id);
              const running = liveTasks.get(id);
              const item = running ?? record;
              const task = reviewing ? record : item;
              if (!item || !task) return null;
              const location = item.folder
                ? t("writing.tasks.folder", { folder: item.folder })
                : (running?.name ??
                  (record?.path ? baseName(record.path) : t("writing.scope.untitled")));
              const decisions = running?.decisions ?? (record ? openDecisions(record.turns) : 0);
              const status =
                running?.status ??
                (record?.pending ? "interrupted" : (record?.turns.at(-1)?.status ?? "complete"));
              return (
                <li key={id} className="space-y-1 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      className="mint-link min-w-0 flex-1 py-0.5 text-[13px] font-medium text-(--mint-fg) wrap-anywhere"
                      disabled={busy}
                      onClick={() => void open(task)}
                    >
                      {item.title}
                    </button>
                    {record && !reviewing && (
                      <Button
                        icon="trash"
                        className="mint-btn-ghost mint-btn-danger mint-btn-sm"
                        aria-label={t("writing.tasks.deleteNamed", { title: item.title })}
                        disabled={busy || !!running?.stop || reviews.get(id)?.busy}
                        onClick={() => {
                          setConfirm(id);
                          deleting.setProblem(null);
                        }}
                      >
                        {t("writing.tasks.delete")}
                      </Button>
                    )}
                  </div>
                  <p className="mint-hint text-(--mint-fg)">
                    {location} · {t(`writing.task.${status}`)}
                    {decisions > 0 && <> · {writingTaskDecisionLabel(t, decisions)}</>}
                  </p>
                  {running && (
                    <p className="mint-hint">
                      {running.recipient} · {running.material}
                    </p>
                  )}
                  {record && (
                    <time className="mint-hint block tabular-nums">
                      {new Date(record.updatedAt).toLocaleString()}
                    </time>
                  )}
                  {confirm === id && (
                    <div className="mint-notice mint-notice-warn mt-1.5 space-y-2">
                      <p>{t("writing.tasks.deletePrompt")}</p>
                      <ErrorNotice message={deleting.problem && "writing.tasks.deleteFailed"} />
                      <div className="flex gap-1.5">
                        <Button
                          className="mint-btn-sm text-(--mint-fg)"
                          disabled={busy}
                          onClick={() => setConfirm(null)}
                        >
                          {t("unsaved.cancel")}
                        </Button>
                        <Button
                          className="mint-btn-sm mint-btn-danger-solid"
                          disabled={busy}
                          onClick={() => void remove(id)}
                        >
                          {t("writing.tasks.deleteConfirm")}
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </dialog>
  );
}
