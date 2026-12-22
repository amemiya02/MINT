import type { MessageKey } from "../../i18n/index.ts";
import { isLocalModelOffline } from "../model.ts";
import type { AttemptStatus } from "../writing-attempt.ts";

export interface WritingFailure {
  readonly status: AttemptStatus;
  /** What to tell the author, when the status alone does not say it. */
  readonly message: MessageKey | null;
  /** The recipient refused the amount of material; the request itself can be sent again. */
  readonly capacity: boolean;
  /** The local model does not answer; the author's input stays for another try. */
  readonly localOffline: boolean;
  /** The recipient has seen the request: sending it again would repeat it, with any tool it used. */
  readonly arrived: boolean;
  /** What the connection reported. */
  readonly reason: unknown;
}

/** Explain why a request ended without a reply. */
export function writingFailure(
  problem: unknown,
  {
    signal,
    endpoint,
    answered,
  }: {
    readonly signal: AbortSignal;
    readonly endpoint?: string;
    /** The recipient answered before the problem, to propose a tool or as one of several batches. */
    readonly answered: boolean;
  },
): WritingFailure {
  const code = problem instanceof Error ? problem.message : problem;
  const ended = {
    message: null,
    capacity: false,
    localOffline: false,
    arrived: true,
    reason: code,
  };
  if (signal.aborted) return { ...ended, status: "stopped" };
  if (code === "agentDeclined") return { ...ended, status: "stopped", message: "agent.declined" };
  if (code === "callLimit") return { ...ended, status: "callLimit" };
  if (code === 402 || code === 429 || code === "limit") return { ...ended, status: "limit" };
  if (code === 413 || code === "materialCapacity")
    return { ...ended, status: "failed", capacity: true, arrived: answered };
  if (code === "network" || code === "timeout" || code === "interrupted") {
    const localOffline = isLocalModelOffline(endpoint, problem);
    return {
      ...ended,
      status: "interrupted",
      localOffline,
      arrived: answered || !localOffline,
      message: localOffline ? "writing.localOffline" : null,
    };
  }
  return { ...ended, status: "failed", message: messages[String(code)] ?? "writing.sendFailed" };
}

const messages: Readonly<Record<string, MessageKey | undefined>> = {
  agentChanged: "agent.reviewAgain",
  agentAccessRequired: "agent.reviewAgain",
  agentTaskCopyUnavailable: "agent.taskCopyUnavailable",
  agentUnavailable: "agent.unavailable",
  agentFailed: "agent.failed",
  invalidReview: "annotationReview.invalid",
  connectionMissing: "draft.connectionUnavailable",
  401: "writing.sendUnauthorized",
  403: "writing.sendUnauthorized",
  invalidKey: "writing.sendUnauthorized",
  404: "writing.sendNotFound",
};
