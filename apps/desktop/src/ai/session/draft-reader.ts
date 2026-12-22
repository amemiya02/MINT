import type { EditorDialect } from "@mint/editor";
import { draftText, readDraftPassages, type SourcePassage } from "../source-passages.ts";
import { replyStatus } from "../writing-attempt.ts";
import {
  allowedMaterials,
  type TaskContext,
  type WritingReply,
  type WritingRequest,
} from "../writing-sender.ts";

/** Asks for the source of each statement in a draft and collects the answers over all batches. */
export function draftReader(dialect: EditorDialect) {
  const passages: SourcePassage[] = [];
  let offset = 0;
  return {
    passages,
    progress: draftText,
    outbound(request: WritingRequest): WritingRequest {
      return allowedMaterials(request.taskContext).length
        ? { ...request, sourcePassages: true }
        : request;
    },
    read(reply: WritingReply, context?: TaskContext): WritingReply {
      if (replyStatus(reply) !== "complete") return { ...reply, text: draftText(reply.text) };
      const draft = readDraftPassages(reply.text, dialect, context, reply.taskCopy ?? undefined);
      if (!draft.text.trim()) throw "invalidReply";
      for (const passage of draft.passages)
        passages.push({ ...passage, from: passage.from + offset });
      offset += draft.text.length + 2; // The run joins completed batches with a blank line.
      return { ...reply, text: draft.text, taskCopy: undefined };
    },
  };
}
