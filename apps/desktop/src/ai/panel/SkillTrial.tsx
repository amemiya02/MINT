import type { MintEditor } from "@mint/editor";
import { useEffect, useState } from "react";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { usePlatform } from "../../platform/context.ts";
import { ErrorNotice } from "../../ui/controls.tsx";
import { WritingSkillEditor } from "../SavedWritingSkills.tsx";
import {
  type SavedWritingSkill,
  saveWritingSkill,
  type WritingSkillDraft,
} from "../saved-writing-skills.ts";
import type { WritingOutcome } from "../session/writing-run.ts";
import { useAction } from "../useAction.ts";
import { useWritingRun } from "../useWritingRun.ts";
import { StopWritingButton, WritingQuestionView } from "../WritingRunControls.tsx";
import { WritingToolOutcome } from "../WritingTool.tsx";
import { writingAttemptBusy } from "../writing-attempt.ts";
import { replacementFromReply } from "../writing-sender.ts";
import { ComposerForm } from "./ComposerForm.tsx";
import { quotedText } from "./SentMaterial.tsx";
import { useSession } from "./session-context.ts";
import { useComposer, useUnsentMessage } from "./useComposer.ts";

/** The text selected right now: a trial works on whatever the author picks to try it on. */
function useSelectedRange(editor: MintEditor) {
  const [{ anchor, head }, setSelection] = useState(() => editor.getSelection());
  useEffect(
    () =>
      editor.subscribe(({ type }) => {
        if (type === "selection" || type === "change") setSelection(editor.getSelection());
      }),
    [editor],
  );
  return { from: Math.min(anchor, head), to: Math.max(anchor, head) };
}

/** Try a writing skill before saving it. Its replies are shown here and never join the task. */
export function SkillTrial({
  initial,
  inSidebar,
  onSaved,
  onClose,
}: {
  readonly initial: WritingSkillDraft;
  readonly inSidebar: boolean;
  readonly onSaved: (skill: SavedWritingSkill) => void;
  readonly onClose: () => void;
}) {
  const platform = usePlatform();
  const shown = useSession();
  const [draft, setDraft] = useState(initial);
  const { run, state } = useWritingRun();
  const working = writingAttemptBusy(state.status);
  const [outcome, setOutcome] = useState<WritingOutcome | null>(null);
  const saving = useAction<MessageKey>();
  const composer = useComposer(shown, {
    unsent: useUnsentMessage(),
    trial: { draft, passage: useSelectedRange(shown.session.origin.editor) },
  });

  async function send() {
    const { recipient, label, tool } = composer;
    if (!recipient || !label) return;
    saving.setProblem(null);
    setOutcome(null);
    const task = await composer.prepare();
    if (task === "folderRead") saving.setProblem("writing.folderRead");
    if (!task || task === "folderRead") return;
    const { plan } = tool;
    const result = await run.start({
      send: recipient.send,
      request: task.request,
      recipient: label,
      endpoint: recipient.kind === "model" ? recipient.endpoint : undefined,
      folder: task.searchFolder,
      plan: task.plan,
      callLimit: task.callLimit,
      tool: plan && { transport: platform.sendMcpRequest, plan },
    });
    if (!result) return;
    setOutcome(result);
    if (composer.settle("failure" in result ? result.failure : null, label, plan)) composer.sent();
  }

  return (
    <>
      <WritingSkillEditor
        draft={draft}
        onChange={(next) => {
          setDraft(next);
          setOutcome(null);
        }}
        onSave={() =>
          void saving.run(
            async () => onSaved(await saveWritingSkill(platform, draft)),
            () => "writing.skill.saveFailed",
          )
        }
        onCancel={onClose}
        saving={saving.busy || working}
      />
      <ErrorNotice message={saving.problem} />
      {state.question && (
        <WritingQuestionView
          question={state.question}
          usage={state.usage}
          vision={composer.vision}
        />
      )}
      {working && <StopWritingButton onStop={() => run.stop()} />}
      {outcome && <TrialResult outcome={outcome} />}
      {outcome && <WritingToolOutcome outcome={state.toolOutcome} />}
      <ComposerForm
        composer={composer}
        inSidebar={inSidebar}
        disabled={saving.busy || working}
        onSend={() => void send()}
      />
    </>
  );
}

function TrialResult({ outcome }: { readonly outcome: WritingOutcome }) {
  const t = useT();
  const reply = "reply" in outcome ? outcome.reply : undefined;
  const problem = "failure" in outcome ? outcome.failure.message : undefined;
  const text = reply
    ? (reply.taskCopy ?? replacementFromReply(reply) ?? reply.text)
    : "partial" in outcome && outcome.partial;
  return (
    <fieldset className="mint-fieldset space-y-2">
      <legend>{t("writing.skill.trialResult")}</legend>
      <p role="status" className="mint-badge">
        {t(`writing.task.${outcome.status}`)}
      </p>
      <ErrorNotice message={problem} />
      <pre className={`mint-prose max-h-40 ${quotedText}`}>{text}</pre>
      {reply?.fileChanges?.map(({ path, text }) => (
        <details key={path} className="mint-disclosure wrap-anywhere">
          <summary>{path}</summary>
          <pre className="mint-pre mint-scroll max-h-40">{text}</pre>
        </details>
      ))}
    </fieldset>
  );
}
