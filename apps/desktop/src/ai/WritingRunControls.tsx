import { useT } from "../i18n/index.ts";
import { Button } from "../ui/controls.tsx";
import { AgentConsentNotice } from "./AgentConsentNotice.tsx";
import { MaterialRequestNotice } from "./MaterialRequest.tsx";
import type { VisionCheck } from "./ModelVision.tsx";
import type { WritingCallUsage, WritingQuestion } from "./session/writing-run.ts";
import { WritingCallPause } from "./WritingCallLimit.tsx";
import { WritingToolNotice } from "./WritingTool.tsx";

/** What a running request needs from the author before it can go on. */
export function WritingQuestionView({
  question,
  usage,
  vision,
}: {
  readonly question: WritingQuestion;
  readonly usage: WritingCallUsage | null;
  readonly vision?: VisionCheck;
}) {
  switch (question.kind) {
    case "calls":
      return <WritingCallPause pause={question} usage={usage} />;
    case "consent":
      return <AgentConsentNotice pending={question} />;
    case "tool":
      return <WritingToolNotice pending={question} />;
    case "material":
      return <MaterialRequestNotice key={question.id} pending={question} vision={vision} />;
  }
}

export function StopWritingButton({ onStop }: { readonly onStop: () => void }) {
  const t = useT();
  return (
    <Button icon="stop" className="self-start" onClick={onStop}>
      {t("writing.task.stop")}
    </Button>
  );
}
