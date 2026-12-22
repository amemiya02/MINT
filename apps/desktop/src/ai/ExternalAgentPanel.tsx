import { useId, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, CloseButton, ErrorNotice, Working } from "../ui/controls.tsx";
import {
  AgentCapabilities,
  AgentConnectionForm,
  AgentPermissions,
} from "./AgentConnectionForm.tsx";
import { Disclosure } from "./Disclosure.tsx";
import { MessageField } from "./MessageField.tsx";
import { ReplyExcerpt } from "./ReplyExcerpt.tsx";
import { RunProblem } from "./RunProblem.tsx";
import { sentContext } from "./session/writing-run.ts";
import { MaterialPicker, TaskContextChecklist, useNamedMaterials } from "./TaskContext.tsx";
import { useAgentConnection } from "./useAgentConnection.ts";
import { useWritingRun } from "./useWritingRun.ts";
import {
  largeWritingSelection,
  useWritingCallLimit,
  WritingCallPlan,
} from "./WritingCallLimit.tsx";
import { useWritingPreferences, WritingPreferences } from "./WritingPreferences.tsx";
import { StopWritingButton, WritingQuestionView } from "./WritingRunControls.tsx";
import { questionNotice, useTaskReport } from "./WritingTasks.tsx";
import { useWritingToolPicker, WritingToolPicker } from "./WritingTool.tsx";
import { writingAttemptBusy } from "./writing-attempt.ts";
import { agentReach } from "./writing-recipients.ts";
import type { WritingSelection } from "./writing-selection.ts";
import { requestMaterials, type WritingRequest } from "./writing-sender.ts";
import type { SavedTurn } from "./writing-tasks.ts";

interface AgentRequest {
  readonly id: string;
  readonly path: string;
  readonly request: WritingRequest;
  readonly callLimit?: number;
}

/** The dialog opens before its agent is known. The author continues with what appears next. */
const focus = (control: HTMLElement | null) => control?.focus();

/** Ask an installed agent about the selected text, and nothing else of the document. */
export function ExternalAgentDialog({
  origin,
  onClose,
  onHide,
  onReveal,
  onResult,
  name,
  folder,
  tabId,
  visible,
}: {
  readonly origin: WritingSelection;
  /** Ends the dialog: the next question starts from a new selection. */
  readonly onClose: () => void;
  /** Hides the dialog while its request goes on. */
  readonly onHide: () => void;
  readonly onReveal: () => void;
  readonly onResult: (id: string, turn: SavedTurn) => void;
  readonly name: string;
  readonly folder: string | null;
  readonly tabId: number;
  readonly visible: boolean;
}) {
  const t = useT();
  const platform = usePlatform();
  const selection = origin.text;
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const { run, state } = useWritingRun();
  const { status, question } = state;
  const working = writingAttemptBusy(status);
  const connection = useAgentConnection();
  const { agent } = connection;
  const [instruction, setInstruction] = useState("");
  const [last, setLast] = useState<AgentRequest | null>(null);
  const preferences = useWritingPreferences(folder);
  const named = useNamedMaterials();
  const callLimit = useWritingCallLimit();
  const picker = useWritingToolPicker();
  const taskContext = named.entries.length
    ? { materials: named.entries.map(({ material }) => material) }
    : undefined;
  const plansCalls = !!taskContext || !!picker.plan || selection.length >= largeWritingSelection;
  const canSend =
    !!agent &&
    !connection.busy &&
    !!instruction.trim() &&
    preferences.available &&
    !picker.incomplete &&
    !named.loading &&
    !named.unconfirmed &&
    !(plansCalls && callLimit.invalid);

  useLayoutEffect(() => {
    if (visible) dialog.current?.showModal();
    else dialog.current?.close();
  }, [visible]);

  useTaskReport(
    last?.id ?? tabId.toString(),
    last && status
      ? {
          id: last.id,
          tabId,
          title: last.request.instruction,
          name,
          recipient: t("writing.recipient.agent", { path: last.path }),
          material: [
            t("writing.scope.selection"),
            ...requestMaterials(last.request).map((item) => item.name),
            ...(question?.kind === "material" || question?.kind === "tool" ? [question.name] : []),
          ].join(" · "),
          status,
          count: 0,
          decisions: Number(!!question),
          background: !visible,
          notice: question
            ? questionNotice(last.id, question)
            : status === "complete"
              ? { id: last.id }
              : undefined,
        }
      : null,
    { stop: () => run.stop(), reveal: onReveal },
  );

  function close() {
    dialog.current?.close();
    if (run.busy) onHide();
    else onClose();
  }

  async function send(next: AgentRequest) {
    const tool = picker.plan;
    setLast(next);
    picker.clear();
    const recipient = t("writing.recipient.agent", { path: next.path });
    const { request } = next;
    const outcome = await connection.send(run, {
      request,
      recipient,
      callLimit: next.callLimit,
      tool: tool && { transport: platform.sendMcpRequest, plan: tool },
    });
    // Without a request that reached the agent there is nothing to come back to.
    if (!outcome?.requests.length) return;
    const complete = outcome.status === "complete" && "reply" in outcome;
    const text = "reply" in outcome ? outcome.reply.text : outcome.partial;
    onResult(next.id, {
      id: next.id,
      instruction: request.instruction,
      preferences: request.preferences,
      material: request.selectedText,
      context: sentContext(outcome.requests),
      baseline: { scope: "selection", requests: outcome.requests },
      reply: complete || outcome.status === "callLimit" ? text : "",
      partial: complete || outcome.status === "callLimit" ? undefined : text,
      recipient,
      recipientId: `agent:${next.path}`,
      toolOutcome: run.getState().toolOutcome ?? undefined,
      direct: false,
      status: outcome.status,
    });
  }

  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      aria-labelledby={title}
      className="mint-dialog mint-scroll m-auto max-h-[85vh] w-[min(34rem,calc(100%-2rem))] p-0"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-(--mint-raised) py-2.5 ps-4 pe-2.5">
        <h2 id={title} className="mint-dialog-title">
          {t("agent.askTitle")}
        </h2>
        <CloseButton onClick={close} />
      </div>
      <div className="flex min-w-0 flex-col gap-3 px-4 pt-1 pb-4 text-[13px]">
        <fieldset disabled={working} className="flex min-w-0 flex-col gap-3">
          {agent ? (
            <>
              <form
                className="flex min-w-0 flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!canSend || working) return;
                  void send({
                    id: crypto.randomUUID(),
                    path: agent.path,
                    request: {
                      instruction: instruction.trim(),
                      preferences: preferences.request,
                      selectedText: selection,
                      taskContext,
                    },
                    callLimit: plansCalls ? callLimit.limit : undefined,
                  });
                }}
              >
                <label className="mint-composer">
                  <span className="mint-label px-3 pt-2">{t("agent.instruction")}</span>
                  <MessageField
                    ref={focus}
                    className="min-h-0 pt-1 pb-2.5"
                    value={instruction}
                    onChange={(event) => setInstruction(event.target.value)}
                  />
                </label>
                <Disclosure
                  className="text-[12.5px]"
                  // The author sees what a new agent or permission can do before agreeing to it.
                  needed={
                    !agent.approved.includes(connection.access) ||
                    preferences.loadFailed ||
                    picker.incomplete ||
                    (plansCalls && callLimit.invalid)
                  }
                  title={t("writing.recipient.agent", { path: agent.path })}
                  summary={t("writing.sends", {
                    material: [
                      t("writing.sends.selection"),
                      ...named.entries.map(({ material }) => material.name),
                      ...(picker.plan ? [picker.plan.tool.name] : []),
                      ...(preferences.request ? [t("writing.sends.preferences")] : []),
                    ].join(" · "),
                    recipient: agentReach(t, agent.path, connection.access),
                  })}
                >
                  <TaskContextChecklist
                    named={named}
                    recipient={t("writing.recipient.agent", { path: agent.path })}
                    selection={selection}
                  />
                  <AgentPermissions connection={connection} onChange={picker.clear} />
                  <AgentCapabilities connection={connection} />
                  {plansCalls && (
                    <WritingCallPlan
                      requests={[{ selectedText: selection, taskContext }]}
                      limit={callLimit}
                      toolEndpoint={picker.plan?.endpoint}
                    />
                  )}
                  <WritingPreferences preferences={preferences} correction={instruction} />
                  <WritingToolPicker picker={picker} />
                </Disclosure>
                <MaterialPicker named={named} />
                <div className="sticky bottom-0 -mx-4 border-t border-(--mint-line) bg-(--mint-raised) px-4 py-2.5">
                  <Button
                    type="submit"
                    className="mint-btn-primary mint-btn-wrap shrink"
                    disabled={!canSend}
                  >
                    {picker.plan?.exact
                      ? t("mcp.send", {
                          send: t("agent.send"),
                          effect: t(`mcp.effect.${picker.plan.effect}`),
                        })
                      : t("agent.send")}
                  </Button>
                </div>
              </form>
              <Disclosure className="text-[12.5px]" summary={t("agent.change")}>
                <AgentConnectionForm connection={connection} onChange={picker.clear} />
              </Disclosure>
            </>
          ) : connection.loaded ? (
            <AgentConnectionForm connection={connection} onChange={picker.clear} first={focus} />
          ) : (
            <Working message="writing.loading" />
          )}
        </fieldset>
        {question && <WritingQuestionView question={question} usage={state.usage} />}
        {status === "working" && <Working message="agent.working" />}
        {working && <StopWritingButton onStop={() => run.stop()} />}
        {status !== "complete" && state.text && (
          <section
            aria-label={t("writing.task.partial")}
            className="mint-panel mint-prose mint-scroll max-h-48 overflow-auto"
          >
            {state.text}
          </section>
        )}
        <RunProblem state={state} />
        {last && status && !working && status !== "complete" && (
          <Button
            icon="undo"
            className="self-start"
            // Another agent or permission needs a message of its own.
            disabled={agent?.path !== last.path}
            onClick={() => void send(last)}
          >
            {t("writing.task.retry")}
          </Button>
        )}
        {status === "complete" && (
          <ReplyExcerpt reply={state.text} origin={origin} originId={tabId} onUsed={close} />
        )}
        <ErrorNotice message={connection.error} />
      </div>
    </dialog>
  );
}
