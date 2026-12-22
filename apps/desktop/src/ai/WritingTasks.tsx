import { createContext, useContext, useEffect, useRef, useState } from "react";
import { type Translate, useT } from "../i18n/index.ts";
import { Button } from "../ui/controls.tsx";
import { Icon, type IconName } from "../ui/Icon.tsx";
import type { WritingQuestion } from "./session/writing-run.ts";
import { type AttemptStatus, writingAttemptBusy } from "./writing-attempt.ts";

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
  readonly reveal: () => void;
}

export const WritingTasksContext = createContext<(id: string, task: WritingTask | null) => void>(
  () => {},
);

/** What the author has to decide before a running request goes on, as the task list announces it. */
export function questionNotice(attemptId: string, question: WritingQuestion) {
  return question.kind === "calls"
    ? { id: `${attemptId}:call:${question.calls}`, detail: question.recipient, decisions: 1 }
    : { id: `${attemptId}:${question.id}`, detail: question.name, decisions: 1 };
}

/**
 * List a request among the window's writing tasks while the calling component is mounted. The
 * list hears about it only when something it shows has changed, not on every streamed word.
 */
export function useTaskReport(
  id: string,
  summary: Omit<WritingTask, "stop" | "reveal"> | null,
  actions: { readonly stop: () => void; readonly reveal: () => void },
) {
  const publish = useContext(WritingTasksContext);
  const latest = useRef(actions);
  latest.current = actions;
  // A summary holds plain values only, so its JSON says whether the list has to change.
  const key = JSON.stringify(summary);
  useEffect(() => {
    const next: typeof summary = JSON.parse(key);
    publish(
      id,
      next && {
        ...next,
        stop: writingAttemptBusy(next.status) ? () => latest.current.stop() : undefined,
        reveal: () => latest.current.reveal(),
      },
    );
  }, [id, key, publish]);
  useEffect(() => () => publish(id, null), [id, publish]);
}

const statusIcon: Partial<Record<AttemptStatus, readonly [name: IconName, color: string]>> = {
  working: ["textCursor", "text-(--mint-muted)"],
  approval: ["shield", "text-(--mint-notice-fg)"],
  complete: ["check", "text-(--mint-success-fg)"],
  stopped: ["stop", "text-(--mint-muted)"],
};

function taskStatusIcon(status: AttemptStatus) {
  const [name, color] = statusIcon[status] ?? ["alert", "text-(--mint-notice-fg)"];
  return <Icon name={name} size={15} className={`mt-0.5 shrink-0 ${color}`} />;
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
                <Button
                  className="mint-btn-sm mint-btn-wrap shrink"
                  onClick={() => {
                    dismiss(notice.id);
                    onReveal(task);
                  }}
                >
                  {t("writing.task.open", { name: task.name })}
                </Button>
                <Button className="mint-btn-ghost mint-btn-sm" onClick={() => dismiss(notice.id)}>
                  {t("writing.tasks.dismissNotice")}
                </Button>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** The tasks the author cannot see from here: those still running, or of another document. */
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
  // Stays while the author is in it: the last task may finish under their hands.
  const [inUse, setInUse] = useState(false);
  if (!inUse && ![...tasks.values()].some((task) => task.stop || task.background)) return null;
  return (
    <section
      aria-label={t("writing.tasks")}
      className="relative z-20 shrink-0 border-b border-l border-(--mint-border) bg-(--mint-bg) text-[13px]"
      onFocus={() => setInUse(true)}
      onBlur={({ currentTarget, relatedTarget }) =>
        // The focused element is still in here when the window itself loses the focus.
        setInUse([relatedTarget, document.activeElement].some((to) => currentTarget.contains(to)))
      }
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
                <Button
                  icon="stop"
                  className="mint-btn-ghost mint-btn-sm ms-auto"
                  onClick={() => {
                    task.stop?.();
                    // This button goes with the reply it stopped.
                    drawer.current?.querySelector("summary")?.focus();
                  }}
                >
                  {t("writing.task.stop")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
