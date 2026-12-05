import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { type Translate, useT } from "../i18n/index.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";
import { materialLabel } from "./material-display.ts";
import { MaterialPreview } from "./TaskContext.tsx";
import type { AttemptStatus } from "./writing-attempt.ts";
import type { NamedMaterial, WritingRequest } from "./writing-sender.ts";

export interface WritingTask {
  readonly id?: string;
  readonly tabId: number;
  readonly title: string;
  readonly name: string;
  readonly folder?: string;
  readonly recipient: string;
  readonly material: string;
  readonly status: AttemptStatus;
  readonly count: number;
  readonly decisions?: number;
  readonly notice?: { readonly id: string; readonly detail?: string; readonly decisions?: number };
  readonly background?: boolean;
  readonly stop?: () => void;
  readonly forget?: () => void;
  readonly reveal: () => void;
}

export const WritingTasksContext = createContext<(id: string, task: WritingTask | null) => void>(
  () => {},
);

export function useWritingTask(task: WritingTask | null) {
  const publish = useContext(WritingTasksContext);
  const localId = useId();
  const id = task?.id ?? localId;
  useEffect(() => {
    publish(id, task);
  }, [id, publish, task]);
  useEffect(() => () => publish(id, null), [id, publish]);
}

const statusIcon: Partial<Record<AttemptStatus, IconName>> = {
  working: "textCursor",
  approval: "shield",
  complete: "check",
  stopped: "stop",
};

function taskStatusIcon(status: AttemptStatus) {
  const name = statusIcon[status] ?? "alert";
  return (
    <Icon
      name={name}
      size={15}
      className={`mt-0.5 shrink-0 ${
        name === "check"
          ? "text-(--mint-success-fg)"
          : name === "alert" || name === "shield"
            ? "text-(--mint-notice-fg)"
            : "text-(--mint-muted)"
      }`}
    />
  );
}

export function writingTaskDecisionLabel(t: Translate, count: number) {
  return t(count === 1 ? "writing.tasks.oneDecision" : "writing.tasks.decisions", {
    count: String(count),
  });
}

export function WritingTaskNotices({
  tasks,
  onReveal,
}: {
  readonly tasks: ReadonlyMap<string, WritingTask>;
  readonly onReveal: (task: WritingTask) => void;
}) {
  const t = useT();
  const seen = useRef(new Set<string>());
  const [announced, setAnnounced] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const next = new Set<string>();
    const current = new Set<string>();
    for (const task of tasks.values()) {
      const id = task.notice?.id;
      if (!id) continue;
      if (task.background) {
        current.add(id);
        if (!seen.current.has(id)) next.add(id);
      }
      seen.current.add(id);
    }
    setAnnounced((previous) => {
      const retained = [...previous].filter((id) => current.has(id));
      return !next.size && retained.length === previous.size
        ? previous
        : new Set([...retained, ...next]);
    });
  }, [tasks]);

  function dismiss(id: string) {
    setAnnounced((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }

  return (
    <section
      aria-label={t("writing.tasks.notifications")}
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-12 z-30 flex max-w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
    >
      {[...tasks.values()].flatMap((task) => {
        const notice = task.notice;
        if (!notice || !task.background || !announced.has(notice.id)) return [];
        return (
          <div
            key={notice.id}
            className="mint-popover pointer-events-auto flex gap-2.5 p-3 text-[13px] wrap-anywhere"
          >
            {taskStatusIcon(task.status)}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium">
                {task.folder ? t("writing.tasks.folder", { folder: task.folder }) : task.name} ·{" "}
                {t(`writing.task.${task.status}`)}
              </p>
              {(notice.detail || !!notice.decisions) && (
                <p className="mint-hint">
                  {[
                    notice.detail,
                    notice.decisions ? writingTaskDecisionLabel(t, notice.decisions) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  className="mint-btn mint-btn-sm mint-btn-wrap shrink"
                  type="button"
                  onClick={() => {
                    dismiss(notice.id);
                    onReveal(task);
                  }}
                >
                  {t("writing.task.open", { name: task.name })}
                </button>
                <button
                  className="mint-btn mint-btn-ghost mint-btn-sm"
                  type="button"
                  onClick={() => dismiss(notice.id)}
                >
                  {t("writing.tasks.dismissNotice")}
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function WritingTasks({
  tasks,
  onAllTasks,
  onReveal,
}: {
  readonly tasks: ReadonlyMap<string, WritingTask>;
  readonly onAllTasks: () => void;
  readonly onReveal: (task: WritingTask) => void;
}) {
  const t = useT();
  const drawer = useRef<HTMLDetailsElement>(null);
  if (!tasks.size) return null;
  return (
    <section
      aria-label={t("writing.tasks")}
      className="relative z-20 shrink-0 border-b border-l border-(--mint-border) bg-(--mint-bg) text-[13px]"
    >
      <details ref={drawer}>
        <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 px-3 text-[12.5px] font-medium text-(--mint-muted) select-none hover:bg-(--mint-hover) hover:text-(--mint-fg) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--mint-accent) [&::-webkit-details-marker]:hidden">
          <Icon name="tasks" size={14} />
          {t("writing.tasks")}
        </summary>
        <ul className="mint-popover mint-scroll absolute top-full right-1 mt-1 max-h-64 w-[min(28rem,calc(100vw-3rem))] overflow-auto p-1.5 wrap-anywhere">
          <li className="mb-1 border-b border-(--mint-line) pb-1">
            <button
              className="mint-nav-item"
              type="button"
              onClick={() => {
                if (drawer.current) drawer.current.open = false;
                onAllTasks();
              }}
            >
              {t("writing.tasks.all")}
            </button>
          </li>
          {[...tasks].map(([id, task]) => (
            <li
              key={id}
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-(--mint-radius-s) px-2 py-1.5 hover:bg-(--mint-hover)"
            >
              <button
                className="mint-link basis-full font-medium text-(--mint-fg)"
                type="button"
                onClick={() => {
                  if (drawer.current) drawer.current.open = false;
                  onReveal(task);
                }}
              >
                {t("writing.task.open", { name: task.name })}
              </button>
              <span className="mint-hint">{task.recipient}</span>
              <span className="mint-hint">{task.material}</span>
              <span role="status" className="mint-hint">
                {t(`writing.task.${task.status}`)} ·{" "}
                {task.count === 1
                  ? t("writing.task.one")
                  : t("writing.task.count", { count: String(task.count) })}
              </span>
              {task.stop && (
                <button
                  className="mint-btn mint-btn-ghost mint-btn-sm ms-auto"
                  type="button"
                  onClick={task.stop}
                >
                  <Icon name="stop" size={13} />
                  {t("writing.task.stop")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function WritingTaskMaterials({
  request,
  approved,
  folder,
}: {
  readonly request: WritingRequest;
  readonly approved: readonly NamedMaterial[];
  readonly folder: string | null;
}) {
  const t = useT();
  const context = request.taskContext;
  const materials = [
    ...(request.selectedText === undefined
      ? []
      : [{ name: t("writing.scope.selection"), text: request.selectedText }]),
    ...(context?.currentDraft ? [context.currentDraft] : []),
    ...(request.folderDocuments?.map(({ path, text }) => ({ name: path, text })) ?? []),
    ...(context?.materials ?? []),
    ...approved,
  ];
  if (!materials.length && !folder) return null;
  return (
    <details
      aria-label={t("writing.task.materials")}
      className="mint-disclosure space-y-1 text-xs wrap-anywhere"
    >
      <summary>{t("writing.task.materials")}</summary>
      {folder && (
        <p className="mint-hint flex items-start gap-1.5">
          <Icon name="folder" size={13} className="mt-0.5 shrink-0" />
          {folder}
        </p>
      )}
      {materials.map((material, position) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The material list is append-only and names may repeat.
        <details key={`${material.name}:${position}`} className="mint-disclosure ms-3">
          <summary>{materialLabel(material, t)}</summary>
          <MaterialPreview material={material} />
        </details>
      ))}
    </details>
  );
}
