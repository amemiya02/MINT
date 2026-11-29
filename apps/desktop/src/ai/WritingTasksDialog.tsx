import { useEffect, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { baseName } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { type WritingTask, writingTaskDecisionLabel } from "./WritingTasks.tsx";
import {
  hasProposedEdits,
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
  const [entries, setEntries] = useState<readonly SavedWritingTask[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openFailure, setOpenFailure] = useState<MessageKey | null>(null);
  const [opening, setOpening] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void writingTaskWrites(tasks)
      .then(() => tasks.list(path, all || reviewing))
      .then(
        (items) => {
          if (current)
            setEntries(
              (reviewing
                ? items.filter((task) => task.path === path && hasProposedEdits(task))
                : items
              ).sort((a, b) => b.updatedAt - a.updatedAt),
            );
        },
        () => {
          if (current) setFailed(true);
        },
      );
    return () => {
      current = false;
    };
  }, [tasks, path, all, reviewing]);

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

  async function open(task: SavedWritingTask | WritingTask) {
    const failure = reviewing ? "writing.review.fileOpenFailed" : "writing.tasks.openFailed";
    setOpenFailure(null);
    setOpening(true);
    try {
      const result = await onOpen(task);
      if (result === true) close();
      else
        setOpenFailure(result === "temporary" ? "writing.temporary.closeBeforeOpening" : failure);
    } catch {
      setOpenFailure(failure);
    } finally {
      setOpening(false);
    }
  }

  async function remove(id: string) {
    if (!entries || deleting) return;
    if (openWritingReviews(tasks).get(id)?.busy) {
      setDeleteFailed(true);
      return;
    }
    setDeleting(true);
    setDeleteFailed(false);
    try {
      await writeTaskCheckpoint(tasks, () => tasks.remove(id));
      setEntries(entries.filter((entry) => entry.id !== id));
      setConfirm(null);
      onDelete(id);
    } catch {
      setDeleteFailed(true);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <dialog
      {...props}
      onCancel={(event) => {
        if (opening || deleting) {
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
          <button
            type="button"
            className="mint-btn mint-btn-ghost mint-btn-sm"
            disabled={opening || deleting}
            onClick={() => onScopeChange(!all)}
          >
            {t(all ? "writing.tasks.current" : "writing.tasks.all")}
          </button>
        )}
        <button
          type="button"
          disabled={opening || deleting}
          className="mint-icon-btn"
          onClick={close}
        >
          <Icon name="close" />
          <span className="sr-only">{t("settings.close")}</span>
        </button>
      </header>
      <div className="space-y-2 px-5 pb-5">
        {openFailure && (
          <p role="alert" className="mint-notice mint-notice-error">
            {t(openFailure)}
          </p>
        )}
        {failed && (
          <p role="alert" className="mint-notice mint-notice-error">
            {t("writing.tasks.loadFailed")}
          </p>
        )}
        {!failed && !entries && (
          <p role="status" className="mint-working">
            {t("writing.tasks.loading")}
          </p>
        )}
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
              const decisions =
                running?.decisions ??
                record?.turns.reduce(
                  (count, turn) =>
                    count +
                    ((turn.suggestions ?? turn.folderChanges)?.filter(
                      ({ status }) => status === "preview",
                    ).length ?? 0),
                  0,
                ) ??
                0;
              const status =
                running?.status ??
                (record?.pending ? "interrupted" : (record?.turns.at(-1)?.status ?? "complete"));
              return (
                <li key={id} className="space-y-1 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      className="mint-link min-w-0 flex-1 py-0.5 text-[13px] font-medium text-(--mint-fg) wrap-anywhere"
                      disabled={opening || deleting}
                      onClick={() => void open(task)}
                    >
                      {item.title}
                    </button>
                    {record && !reviewing && (
                      <button
                        type="button"
                        className="mint-btn mint-btn-ghost mint-btn-danger mint-btn-sm"
                        aria-label={t("writing.tasks.deleteNamed", { title: item.title })}
                        disabled={opening || deleting || !!running?.stop || reviews.get(id)?.busy}
                        onClick={() => {
                          setConfirm(id);
                          setDeleteFailed(false);
                        }}
                      >
                        <Icon name="trash" size={13} />
                        {t("writing.tasks.delete")}
                      </button>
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
                      {deleteFailed && (
                        <p role="alert" className="mint-notice mint-notice-error">
                          {t("writing.tasks.deleteFailed")}
                        </p>
                      )}
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          className="mint-btn mint-btn-sm text-(--mint-fg)"
                          disabled={deleting}
                          onClick={() => setConfirm(null)}
                        >
                          {t("unsaved.cancel")}
                        </button>
                        <button
                          type="button"
                          className="mint-btn mint-btn-sm mint-btn-danger-solid"
                          disabled={deleting}
                          onClick={() => void remove(id)}
                        >
                          {t("writing.tasks.deleteConfirm")}
                        </button>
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
