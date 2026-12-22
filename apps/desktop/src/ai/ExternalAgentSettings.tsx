import { useT } from "../i18n/index.ts";
import { Button, ErrorNotice, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import {
  AgentCapabilities,
  AgentConnectionForm,
  AgentPermissions,
} from "./AgentConnectionForm.tsx";
import { AgentConsentNotice } from "./AgentConsentNotice.tsx";
import { ConnectionSection } from "./ConnectionSection.tsx";
import type { ExternalAgent } from "./external-agent.ts";
import { RunProblem } from "./RunProblem.tsx";
import { useAgentConnection } from "./useAgentConnection.ts";
import { useWritingRun } from "./useWritingRun.ts";
import { StopWritingButton } from "./WritingRunControls.tsx";
import { writingAttemptBusy } from "./writing-attempt.ts";

interface Props {
  readonly onConnectionsChanged: (agents: ExternalAgent[]) => void;
}

export function ExternalAgentSettings(props: Props) {
  const t = useT();
  return (
    <ConnectionSection title={t("agent.title")} icon="terminal">
      <AgentTrial {...props} />
    </ConnectionSection>
  );
}

/** Connect an agent and try it with a sample. */
function AgentTrial({ onConnectionsChanged }: Props) {
  const t = useT();
  const connection = useAgentConnection(onConnectionsChanged);
  const { agent, access } = connection;
  const { run, state } = useWritingRun();
  const working = writingAttemptBusy(state.status);
  const { question } = state;
  const instruction = t("agent.sampleInstruction");
  const selectedText = t("agent.sampleText");

  function start() {
    if (!agent) return;
    void connection.send(run, {
      recipient: t("writing.recipient.agent", { path: agent.path }),
      request: {
        instruction,
        selectedText,
        responseFormat: access === "taskCopy" ? "replacement" : undefined,
      },
      readReply: (reply) => ({ ...reply, text: reply.taskCopy ?? reply.text }),
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 text-[13px]">
      <fieldset disabled={working} className="flex min-w-0 flex-col gap-3">
        <AgentConnectionForm connection={connection} onChange={() => run.reset()} />
        {agent && (
          <div className="flex min-w-0 flex-col gap-3 border-t border-(--mint-line) pt-3">
            <p className="mint-hint break-all">{t("agent.recipient", { path: agent.path })}</p>
            <AgentPermissions connection={connection} onChange={() => run.reset()} />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="mint-label">{t("agent.material")}</p>
              <pre className="mint-pre mint-scroll max-h-32">{selectedText}</pre>
            </div>
            <p className="flex items-start gap-1.5">
              <Icon name="comment" size={14} className="mt-0.5 shrink-0 text-(--mint-muted)" />
              {instruction}
            </p>
            <Button
              className="mint-btn-primary self-start"
              disabled={connection.busy}
              onClick={start}
            >
              {t("agent.try")}
            </Button>
            <AgentCapabilities connection={connection} />
          </div>
        )}
      </fieldset>
      {question?.kind === "consent" ? (
        <AgentConsentNotice pending={question} />
      ) : (
        working && (
          <>
            <Working message="agent.working" />
            <StopWritingButton onStop={() => run.stop()} />
          </>
        )
      )}
      {state.status === "complete" && (
        <p role="status" className="mint-panel mint-prose mint-scroll max-h-64 overflow-auto">
          {state.text}
        </p>
      )}
      <RunProblem state={state} />
      <ErrorNotice message={connection.error} />
    </div>
  );
}
