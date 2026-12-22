import { useState } from "react";
import { useStore } from "../ai/observable.ts";
import type { WritingRun } from "../ai/session/writing-run.ts";
import { useTaskReport } from "../ai/WritingTasks.tsx";
import { writingAttemptBusy } from "../ai/writing-attempt.ts";
import type { ReviewedDocument, SentReview } from "./annotation-reviews.ts";

/**
 * Lists a review among the window's writing tasks while it runs, and after it ended until the
 * author has seen the annotation panel.
 */
export function ReviewReport({
  document,
  run,
  sent,
  title,
  name,
  material,
  count,
  visible,
  onReveal,
}: {
  readonly document: ReviewedDocument;
  readonly run: WritingRun;
  readonly sent: SentReview | null;
  readonly title: string;
  readonly name: string;
  readonly material: string;
  readonly count: number;
  readonly visible: boolean;
  readonly onReveal: () => void;
}) {
  const status = useStore(run, (state) => state.status);
  const tabId = useStore(document.store, () => document.tab()?.id);
  const [seen, setSeen] = useState<string>();
  const running = !!status && writingAttemptBusy(status);
  if (sent && status && !running && visible && seen !== sent.id) setSeen(sent.id);
  useTaskReport(
    `annotations:${document.id}:${title}`,
    sent && status && tabId !== undefined && seen !== sent.id
      ? {
          tabId,
          title,
          name,
          recipient: sent.recipient,
          material,
          status,
          count,
          background: !visible,
          notice: status === "complete" ? { id: sent.id } : undefined,
        }
      : null,
    { stop: () => run.stop(), reveal: onReveal },
  );
  return null;
}
