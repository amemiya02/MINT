import type { WritingRecipient } from "../writing-recipients.ts";
import { replacementFromReply, splitWritingProgress } from "../writing-sender.ts";
import type { WritingTaskInput } from "./attempt.ts";
import type { WritingOutcome } from "./writing-run.ts";

/** What an outcome holds for its task: the text, the replacement it proposes and what stayed unfinished. */
export function readOutcome(
  task: WritingTaskInput,
  connection: WritingRecipient,
  outcome: WritingOutcome,
) {
  const reply = "reply" in outcome ? outcome.reply : undefined;
  const failure = "failure" in outcome ? outcome.failure : null;
  const complete = outcome.status === "complete";
  const editing = task.action !== "comment" && task.request.responseFormat !== "draft";
  // An agent with a task copy edits the copy. Everyone else frames the replacement in the reply.
  const framed = editing && !(connection.kind === "agent" && connection.access === "taskCopy");
  const text = reply?.taskCopy ?? reply?.text ?? ("partial" in outcome ? outcome.partial : "");
  const progress = splitWritingProgress(reply && !framed ? reply.text : text, framed);
  const replacement =
    !editing || task.folder
      ? undefined
      : complete && reply
        ? replacementFromReply(reply)
        : (reply?.taskCopy ?? progress.replacement);
  const finished = complete || outcome.status === "callLimit";
  return {
    reply,
    failure,
    complete,
    text,
    replacement,
    /** The answer as the conversation shows it. */
    answer: replacement ?? (finished ? text : ""),
    partial: finished ? "" : progress.partial,
  };
}
