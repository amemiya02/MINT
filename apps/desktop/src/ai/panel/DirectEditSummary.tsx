import type { ReactNode } from "react";
import { useT } from "../../i18n/index.ts";
import { Button } from "../../ui/controls.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { isApplied, reviewStatus, type Turn } from "../session/suggestion-ledger.ts";
import { WritingToolOutcome } from "../WritingTool.tsx";
import { useSession } from "./session-context.ts";
import { useDraft } from "./useDraft.ts";

const quiet = "mint-btn-ghost mint-btn-sm";

/** One line about edits MINT has just made, with the way back. */
export function DirectEditSummary({
  turn,
  close,
  onChanges,
  onReview,
  onCompare,
}: {
  readonly turn: Turn;
  readonly close: ReactNode;
  readonly onChanges: () => void;
  readonly onReview: () => void;
  /** Offered when another connection could answer the same message. */
  readonly onCompare?: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const draft = useDraft(session.origin.editor);
  const suggestions = turn.suggestions ?? [];
  const applied = suggestions.filter((item) => isApplied(item, draft)).length;
  const pending = suggestions.filter((item) => reviewStatus(item, draft) === "preview").length;
  const summary = pending
    ? t("writing.edit.summary", { applied: String(applied), pending: String(pending) })
    : applied === 0
      ? t("writing.edit.noneApplied")
      : applied === 1
        ? t("writing.edit.applied")
        : t("writing.edit.summary", { applied: String(applied), pending: "0" });

  async function undo() {
    if (await session.revert(suggestions)) onChanges();
    else session.origin.editor.focus();
  }

  return (
    <section
      aria-label={t("writing.ask")}
      className="mint-popover absolute right-3 bottom-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 p-1.5 ps-3 text-[13px]"
    >
      <Icon name="check" className="shrink-0 text-(--mint-success-fg)" />
      <span role="status" className="me-1.5 font-medium">
        {summary}
      </span>
      <WritingToolOutcome outcome={turn.toolOutcome} />
      <Button className="mint-btn-sm" onClick={onChanges}>
        {t("writing.viewChanges")}
      </Button>
      {pending > 0 && (
        <Button className={quiet} onClick={onReview}>
          {t("writing.review.title")}
        </Button>
      )}
      {applied > 0 && (
        <Button icon="undo" className={quiet} onClick={() => void undo()}>
          {t("writing.edit.undoDirect")}
        </Button>
      )}
      {onCompare && (
        <Button className={quiet} onClick={onCompare}>
          {t("writing.compare.retry")}
        </Button>
      )}
      {close}
    </section>
  );
}
