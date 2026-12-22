import { useEffect } from "react";
import { Working } from "../../ui/controls.tsx";
import { useModelVision } from "../ModelVision.tsx";
import { useStore } from "../observable.ts";
import type { Attempt } from "../session/attempt.ts";
import { StopWritingButton, WritingQuestionView } from "../WritingRunControls.tsx";
import { splitWritingProgress } from "../writing-sender.ts";
import { AttemptMaterials, quotedText } from "./SentMaterial.tsx";
import { useSession } from "./session-context.ts";

/** The reply as it arrives. Only this small part renders again for every streamed piece. */
export function ArrivingReply() {
  const { session } = useSession();
  const text = useStore(session.run, (state) => state.text);
  const status = useStore(session.run, (state) => state.status);
  const task = useStore(session, (state) => state.sending?.task);
  if (status !== "working") return null;
  const { partial } = splitWritingProgress(text, !!(task?.target || task?.rewrite));
  return (
    <>
      <Working message="writing.task.working" />
      {partial && <pre className={`mint-prose max-h-60 ${quotedText}`}>{partial}</pre>}
    </>
  );
}

/** What the author can do while a reply arrives: answer its question, or stop it. */
export function SendingControls({ sending }: { readonly sending: Attempt }) {
  const { session, connections } = useSession();
  const visionFor = useModelVision();
  const question = useStore(session.run, (state) => state.question);
  const usage = useStore(session.run, (state) => state.usage);
  const { action, fillPage } = sending.task;
  useEffect(() => {
    if (!question || action !== "direct" || fillPage) return;
    // An answered question takes the focus with it. Its edit lands in the text, so go there.
    return () => {
      if (session.run.getState().status === "working") session.origin.editor.focus();
    };
  }, [question, action, fillPage, session]);
  return (
    <>
      <AttemptMaterials attempt={sending} />
      {question && (
        <WritingQuestionView
          question={question}
          usage={usage}
          vision={visionFor(connections.recipients.find(({ id }) => id === sending.recipientId))}
        />
      )}
      <StopWritingButton onStop={() => session.stop()} />
    </>
  );
}
