import { useMemo } from "react";
import { useT } from "../../i18n/index.ts";
import { useTabStore } from "../../tabs/context.ts";
import { tabName } from "../../tabs/tab-name.ts";
import type { Tab } from "../../tabs/tab-store.ts";
import { useStore } from "../observable.ts";
import { type SelectionEdit, selectionEdits } from "../selection-edits.ts";
import type { WritingSession } from "../session/writing-session.ts";
import { questionNotice, useTaskReport } from "../WritingTasks.tsx";
import { requestMaterials, splitWritingProgress } from "../writing-sender.ts";
import { openDecisions } from "../writing-tasks.ts";

/** Lists the session among the window's writing tasks. It stays mounted while the panel is closed. */
export function SessionReport({
  session,
  tab,
  background,
  onReveal,
}: {
  readonly session: WritingSession;
  readonly tab: Tab;
  readonly background: boolean;
  readonly onReveal: () => void;
}) {
  const t = useT();
  const store = useTabStore();
  const { sending, attempt, title } = useStore(session, (state) => state);
  const turns = useStore(session.ledger, (state) => state.turns);
  const run = useStore(session.run, (state) => state);
  const { id, folder } = session.origin;
  const shown = sending ?? attempt;
  const status = sending ? (run.status ?? "working") : attempt?.status;

  const target = sending?.task.rewrite?.current ?? sending?.task.target?.text;
  const arriving = splitWritingProgress(run.text, target !== undefined).replacement;
  const count = useMemo(() => {
    if (!sending) return attempt?.folderChangeCount ?? attempt?.decisions ?? 0;
    if (arriving === undefined || target === undefined) return 0;
    const edits: readonly SelectionEdit[] = selectionEdits(target, arriving);
    return sending.task.rewrite ? Math.min(edits.length, 1) : edits.length;
  }, [sending, attempt, arriving, target]);

  const question = sending ? run.question : null;
  const summary =
    shown && status
      ? {
          id,
          tabId: session.tabId,
          title,
          name: tabName(t, tab),
          folder,
          recipient: shown.recipient,
          material: [
            t(shown.task.fillPage ? "writing.scope.untitled" : `writing.scope.${shown.task.scope}`),
            ...requestMaterials(shown.task.request).map(({ name }) => name),
            ...(question && question.kind !== "calls" ? [question.name] : []),
          ].join(" · "),
          status,
          count,
          decisions: openDecisions(turns) + Number(!!question),
          background,
          notice: question
            ? questionNotice(shown.id, question)
            : status === "complete"
              ? { id: shown.id, decisions: shown.decisions }
              : undefined,
        }
      : null;
  useTaskReport(id, summary, {
    stop: () => session.stop(),
    reveal() {
      store.activate(session.tabId);
      onReveal();
    },
  });
  return null;
}
