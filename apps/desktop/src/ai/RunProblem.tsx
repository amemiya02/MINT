import { type MessageKey, useT } from "../i18n/index.ts";
import { ErrorNotice } from "../ui/controls.tsx";
import type { WritingRunState } from "./session/writing-run.ts";
import { writingAttemptBusy } from "./writing-attempt.ts";

/** Why a finished request brought no complete reply. */
export function RunProblem({
  state: { status, failure },
  message = failure?.message,
}: {
  readonly state: WritingRunState;
  readonly message?: MessageKey | null;
}) {
  const t = useT();
  if (!status || status === "complete" || writingAttemptBusy(status)) return null;
  // Stopping is what the author asked for, not a failure to explain.
  const problem = status === "stopped" ? failure?.message : message;
  return problem ? (
    <ErrorNotice message={problem} />
  ) : (
    <p role="status" className="mint-notice mint-notice-warn">
      {t(`writing.task.${status}`)}
    </p>
  );
}
