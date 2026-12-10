import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";
import { MaterialRequestNotice, type useMaterialRequests } from "./MaterialRequest.tsx";
import type { VisionCheck } from "./ModelVision.tsx";
import { WritingCallPause } from "./WritingCallLimit.tsx";
import { WritingToolNotice, WritingToolOutcome } from "./WritingTool.tsx";
import type { MaterialDecision } from "./writing-sender.ts";

/** Active approval, call-limit pause, and tool outcome stack shared across writing panels. */
export function WritingApprovalStack({
  materialRequests,
  platform,
  vision,
  showUsage = true,
  showOutcome = true,
  onMaterialDecision,
}: {
  readonly materialRequests: ReturnType<typeof useMaterialRequests>;
  readonly platform?: Platform;
  readonly vision?: VisionCheck;
  readonly showUsage?: boolean;
  readonly showOutcome?: boolean;
  readonly onMaterialDecision?: (decision: MaterialDecision) => void;
}) {
  const { paused, pending, usage, externalTool } = materialRequests;
  return (
    <>
      {paused && <WritingCallPause pause={paused} usage={showUsage ? usage : undefined} />}
      {externalTool.pending && (
        <WritingToolNotice pending={externalTool.pending} onDecision={externalTool.decide} />
      )}
      {showOutcome && <WritingToolOutcome outcome={externalTool.outcome} />}
      {pending && platform && (
        <MaterialRequestNotice
          key={pending.id}
          pending={pending}
          platform={platform}
          vision={vision}
          onDecision={onMaterialDecision ?? materialRequests.decide}
        />
      )}
    </>
  );
}

/** Shared stop button for active writing tasks. */
export function StopWritingButton({ onStop }: { readonly onStop: () => void }) {
  const t = useT();
  return (
    <button type="button" className="mint-btn self-start" onClick={onStop}>
      <Icon name="stop" size={14} />
      {t("writing.task.stop")}
    </button>
  );
}
