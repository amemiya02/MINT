import { useState } from "react";
import { useT } from "../../i18n/index.ts";
import { Button, ErrorNotice } from "../../ui/controls.tsx";
import { useStore } from "../observable.ts";
import { SourcePassageReview } from "../SourcePassageReview.tsx";
import { mapReviewRanges } from "../session/review-ranges.ts";
import type { Turn } from "../session/suggestion-ledger.ts";
import { WritingReportedUsage } from "../WritingCallLimit.tsx";
import { AppliedWritingPreferences } from "../WritingPreferences.tsx";
import { WritingToolOutcome } from "../WritingTool.tsx";
import { useSession } from "./session-context.ts";

/** What stays above a draft that is on the page: its sources, and what was used to write it. */
export function AppliedDraft({
  turn,
  showReply,
  onShowReply,
  onReverted,
  onCloseTemporary,
}: {
  readonly turn: Turn;
  readonly showReply: boolean;
  readonly onShowReply: (shown: boolean) => void;
  readonly onReverted: () => void;
  readonly onCloseTemporary?: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const { editor } = session.origin;
  const usage = useStore(session.run, (state) => state.usage);
  const saveFailed = useStore(session, (state) => state.saveFailed);
  const [conflict, setConflict] = useState(false);
  const { reply, sourcePassages, context, preferences, toolOutcome } = turn;

  function revert() {
    const live = editor.getText();
    const range = mapReviewRanges(reply, live).range({ from: 0, to: reply.length, located: true });
    if (!range.located || live.slice(range.from, range.to) !== reply) {
      setConflict(true);
      onShowReply(true);
      return;
    }
    editor.replaceRanges([{ ...range, text: "" }], { lineEndings: "preserve" });
    onShowReply(false);
    onReverted();
  }

  return (
    <>
      {onCloseTemporary && (
        <div className="flex flex-wrap items-center gap-2 border-b border-(--mint-line) px-4 py-2 text-[13px]">
          <Button className="mint-btn-sm" onClick={onCloseTemporary}>
            {t("writing.temporary.close")}
          </Button>
          <Button icon="undo" className="mint-btn-sm" onClick={revert}>
            {t("writing.edit.revertAll")}
          </Button>
          {conflict && (
            <ErrorNotice message="writing.edit.revertConflict" className="min-w-0 flex-1" />
          )}
        </div>
      )}
      {!!sourcePassages?.length && (
        <div className="mint-scroll max-h-[45%] shrink-0 overflow-auto border-b border-(--mint-line) px-4 py-2">
          <SourcePassageReview turn={turn} passages={sourcePassages} />
        </div>
      )}
      {showReply && (
        <section
          aria-label={t("command.file.draftWithAi")}
          className="mint-scroll max-h-[70%] shrink-0 overflow-auto border-b border-(--mint-line) px-4 py-3 text-[13px]"
        >
          <div className="mx-auto w-full max-w-[46rem] space-y-2">
            <header className="flex items-center justify-between gap-2">
              <h2 className="mint-section-title min-w-0 wrap-anywhere">{turn.instruction}</h2>
              <Button
                icon="close"
                className="mint-btn-ghost mint-btn-sm"
                onClick={() => {
                  onShowReply(false);
                  editor.focus();
                }}
              >
                {t("settings.close")}
              </Button>
            </header>
            <textarea
              aria-label={t("writing.reply")}
              className="mint-pre mint-scroll block w-full resize-y focus-visible:outline-2 focus-visible:outline-(--mint-accent)"
              readOnly
              rows={3}
              value={reply}
            />
          </div>
        </section>
      )}
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-(--mint-line) px-4 py-2 text-[12.5px] empty:hidden">
        {preferences && (
          <details className="mint-disclosure">
            <summary>{t("writing.preference.used")}</summary>
            <AppliedWritingPreferences preferences={preferences} />
          </details>
        )}
        <WritingToolOutcome outcome={toolOutcome} />
        {(context || (usage?.reportedCalls ?? 0) > 1) && <WritingReportedUsage usage={usage} />}
        {saveFailed && <ErrorNotice message="writing.tasks.saveFailed" />}
      </div>
    </>
  );
}
