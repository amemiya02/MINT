import type { WritingReply } from "./writing-sender.ts";

export type AttemptStatus =
  | "working"
  | "approval"
  | "paused"
  | "complete"
  | "stopped"
  | "interrupted"
  | "limit"
  | "callLimit"
  | "failed";

export function replyStatus(reply: WritingReply): AttemptStatus {
  if (reply.finishReason === "length") return "limit";
  return reply.finishReason == null || reply.finishReason === "stop" ? "complete" : "interrupted";
}

export function writingAttemptBusy(status?: AttemptStatus | null): boolean {
  return status === "working" || status === "approval" || status === "paused";
}
