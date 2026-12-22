import { useT } from "../../i18n/index.ts";
import { Button, ErrorNotice } from "../../ui/controls.tsx";
import { useModelVision, VisionControl } from "../ModelVision.tsx";
import { useStore } from "../observable.ts";
import type { Attempt, WritingTaskInput } from "../session/attempt.ts";
import { WritingRetryEstimate } from "../WritingCallLimit.tsx";
import {
  sameRecipient,
  type WritingRecipient,
  writingRecipientReach,
} from "../writing-recipients.ts";
import { hasTaskImages } from "../writing-sender.ts";
import type { WritingToolPlan } from "../writing-tool-call.ts";
import { OtherRecipient } from "./OtherRecipient.tsx";
import { AttemptMaterials } from "./SentMaterial.tsx";
import { useSession } from "./session-context.ts";

export function canRetry(attempt: Attempt | null): attempt is Attempt {
  return (
    !!attempt &&
    attempt.status !== "complete" &&
    !attempt.failure?.capacity &&
    attempt.folderChangeCount === undefined
  );
}

/** What went wrong with the last message, and the ways to send it again. */
export function FailedAttempt({
  attempt,
  tool,
  onSend,
}: {
  readonly attempt: Attempt;
  /** Offered again to the same connection. */
  readonly tool?: WritingToolPlan;
  readonly onSend: (
    task: WritingTaskInput,
    recipient: WritingRecipient,
    tool?: WritingToolPlan,
  ) => void;
}) {
  const t = useT();
  const { session, connections } = useSession();
  const { recipients } = connections;
  const visionFor = useModelVision();
  const usage = useStore(session.run, (state) => state.usage);
  const { task, status, failure } = attempt;
  const requests = task.replay ?? [task.request];
  const same = recipients.find((candidate) => sameRecipient(candidate, attempt.recipientId));
  const hasImages = hasTaskImages(...requests.map(({ taskContext }) => taskContext));
  const vision = hasImages ? visionFor(same) : undefined;
  const others = task.alternativeTo
    ? []
    : recipients.filter(
        (candidate) =>
          candidate !== same &&
          (!task.folder || (candidate.kind === "agent" && candidate.access === "taskCopy")),
      );
  // Another connection shows its edit first, unless the first one was never reached. A blank page
  // has nothing to compare a draft with.
  const previews = task.action === "direct" && !failure?.localOffline && !task.fillPage;
  return (
    <section aria-label={t(`writing.task.${status}`)} className="mint-panel space-y-2">
      <p role="status" className="mint-badge mint-badge-warn">
        {t(`writing.task.${status}`)}
      </p>
      <ErrorNotice message={failure?.message} />
      <AttemptMaterials attempt={attempt} />
      {vision && !vision.verified && <VisionControl check={vision} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="mint-btn-primary"
          disabled={!same || (hasImages && !vision?.verified)}
          onClick={() => same && onSend(task, same, tool)}
        >
          {tool
            ? t("mcp.send", {
                send: t("writing.task.retry"),
                effect: t(`mcp.effect.${tool.effect}`),
              })
            : t("writing.task.retry")}
        </Button>
        {tool && <span className="mint-hint">{t("mcp.selected", { name: tool.tool.name })}</span>}
        {/* Its permission may have changed since. */}
        {same?.kind === "agent" && (
          <span className="mint-hint">{writingRecipientReach(t, same)}</span>
        )}
        <WritingRetryEstimate usage={usage} />
      </div>
      {others.length > 0 && (
        <OtherRecipient
          options={others}
          requests={requests}
          searchFolder={task.searchFolder ?? undefined}
          sendLabel={() => t("writing.task.retryOther")}
          onSend={(recipient) =>
            onSend(previews ? { ...task, action: "preview" } : task, recipient)
          }
        />
      )}
    </section>
  );
}
