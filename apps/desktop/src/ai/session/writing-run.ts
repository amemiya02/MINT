import type { AgentAccess } from "../external-agent.ts";
import type { MaterialPlan } from "../MaterialCapacity.tsx";
import { materialBytes } from "../material-size.ts";
import type { McpTransport } from "../mcp.ts";
import { Store } from "../observable.ts";
import { type AttemptStatus, replyStatus } from "../writing-attempt.ts";
import type {
  MaterialDecision,
  NamedMaterial,
  TaskContext,
  WritingReply,
  WritingRequest,
  WritingSender,
} from "../writing-sender.ts";
import type { WritingToolRecord } from "../writing-tasks.ts";
import {
  type ToolCallRequest,
  type WritingToolPlan,
  withWritingTool,
} from "../writing-tool-call.ts";
import { type WritingFailure, writingFailure } from "./writing-failure.ts";

export interface WritingCallUsage {
  readonly totalTokens: number;
  readonly reportedCalls: number;
  readonly repeatedInputTokens: number;
  readonly repeatedCalls: number;
}

interface MaterialRequest {
  readonly name: string;
  readonly purpose: string;
  readonly query?: string;
}

export interface MaterialQuestion extends MaterialRequest {
  readonly kind: "material";
  readonly id: string;
  readonly recipient: string;
  readonly folder: string | null;
  readonly remainingBytes?: number;
  decide(decision: MaterialDecision): void;
}

export interface ToolQuestion extends ToolCallRequest {
  readonly kind: "tool";
  decide(allow: boolean): void;
}

/** An agent may start, or do more than before, only after the author agreed. */
interface AgentConsent {
  readonly path: string;
  readonly access: AgentAccess;
  /** The agent was approved for something else before. */
  readonly expands: boolean;
  readonly preferences: WritingRequest["preferences"];
}

export interface ConsentQuestion extends AgentConsent {
  readonly kind: "consent";
  readonly id: string;
  readonly name: string;
  decide(allow: boolean): void;
}

export interface CallQuestion {
  readonly kind: "calls";
  readonly recipient: string;
  readonly calls: number;
  readonly completed: string;
  decide(allow: boolean): void;
}

/** Something only the author can answer before the request continues. */
export type WritingQuestion = MaterialQuestion | ToolQuestion | CallQuestion | ConsentQuestion;

export interface WritingRunState {
  readonly status: AttemptStatus | null;
  /** The reply received so far, without protocol messages. */
  readonly text: string;
  readonly question: WritingQuestion | null;
  /** Material the author allowed while this request was running. */
  readonly approved: readonly NamedMaterial[];
  readonly usage: WritingCallUsage | null;
  readonly toolOutcome: WritingToolRecord | null;
  readonly failure: WritingFailure | null;
}

export interface WritingRunInput {
  readonly send: WritingSender;
  readonly request: WritingRequest;
  readonly recipient: string;
  readonly endpoint?: string;
  readonly folder?: string | null;
  readonly taskId?: string;
  readonly plan?: MaterialPlan;
  /** Requests of an earlier attempt, sent again exactly as they were approved. */
  readonly replay?: readonly (WritingRequest | undefined)[];
  readonly callLimit?: number;
  readonly consent?: AgentConsent;
  readonly tool?: { readonly transport: McpTransport; readonly plan: WritingToolPlan };
  /** Each request that reached the connection, with the material the author approved for it. */
  readonly onRequests?: (requests: readonly WritingRequest[]) => void;
  /** Finish one reply before replies to several batches are joined. */
  readonly readReply?: (reply: WritingReply, context?: TaskContext) => WritingReply;
  /** What to show of a reply that is still arriving. */
  readonly readProgress?: (text: string) => string;
}

export type WritingOutcome =
  | {
      readonly status: AttemptStatus;
      readonly reply: WritingReply;
      readonly requests: readonly WritingRequest[];
    }
  | {
      readonly status: AttemptStatus;
      readonly failure: WritingFailure;
      readonly partial: string;
      readonly requests: readonly WritingRequest[];
    };

const idle: WritingRunState = {
  status: null,
  text: "",
  question: null,
  approved: [],
  usage: null,
  toolOutcome: null,
  failure: null,
};
const noUsage: WritingCallUsage = {
  totalTokens: 0,
  reportedCalls: 0,
  repeatedInputTokens: 0,
  repeatedCalls: 0,
};

function requestedMaterial(reply: WritingReply): MaterialRequest | undefined {
  if (reply.taskCopy != null || reply.fileChanges?.length) return;
  if (reply.finishReason != null && reply.finishReason !== "stop") return;
  const text = reply.text.trim();
  // Preserve ordinary prose and Markdown. The protocol reserves one whole JSON reply.
  if (!text.startsWith("{")) return;
  try {
    const { requestMaterial } = JSON.parse(text);
    const { name, purpose, query } = requestMaterial ?? {};
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 200 ||
      typeof purpose !== "string" ||
      !purpose.trim() ||
      purpose.length > 2000
    )
      return;
    return {
      name: name.trim(),
      purpose: purpose.trim(),
      query: typeof query === "string" && query.length <= 200 ? query.trim() : undefined,
    };
  } catch {
    return;
  }
}

/**
 * One request to a writing connection, from sending to the settled result. It runs outside React:
 * batches, streaming, call limits, material and tool questions, stopping and failures all end here.
 */
export class WritingRun extends Store<WritingRunState> {
  private controller: AbortController | null = null;
  /** The recipient has answered at least one request of this run. */
  private answered = false;

  constructor() {
    super(idle);
  }

  get busy() {
    return this.controller !== null;
  }

  stop() {
    this.controller?.abort();
  }

  /** Forget the last result. A running request keeps its state. */
  reset() {
    if (!this.busy) this.set(idle);
  }

  /**
   * Send and wait for the outcome; never rejects. The run stays busy until `settle` has handled
   * the outcome, so a second request cannot start in between.
   */
  async start(
    input: WritingRunInput,
    settle?: (outcome: WritingOutcome, signal: AbortSignal) => void | Promise<void>,
  ): Promise<WritingOutcome | undefined> {
    if (this.controller) return;
    const controller = new AbortController();
    const { signal } = controller;
    this.controller = controller;
    this.answered = false;
    this.set({ ...idle, status: "working" });
    const requests: WritingRequest[] = [];
    let outcome: WritingOutcome;
    try {
      const reply = await this.exchange(input, requests, signal);
      signal.throwIfAborted();
      outcome = { status: replyStatus(reply), reply, requests };
    } catch (problem) {
      const { answered } = this;
      const failure = writingFailure(problem, { signal, endpoint: input.endpoint, answered });
      outcome = { status: failure.status, failure, partial: this.getState().text, requests };
    }
    try {
      await settle?.(outcome, signal);
    } finally {
      this.controller = null;
      this.set({
        status: outcome.status,
        text: "reply" in outcome ? outcome.reply.text : outcome.partial,
        question: null,
        failure: "failure" in outcome ? outcome.failure : null,
      });
    }
    return outcome;
  }

  private ask<Decision>(
    signal: AbortSignal,
    status: AttemptStatus,
    question: (decide: (decision: Decision) => void) => WritingQuestion,
  ): Promise<Decision> {
    return new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      signal.throwIfAborted();
      signal.addEventListener("abort", stop, { once: true });
      this.set({
        status,
        question: question((decision) => {
          signal.removeEventListener("abort", stop);
          if (signal.aborted) return;
          this.set({ status: "working", question: null });
          resolve(decision);
        }),
      });
    });
  }

  private async exchange(
    input: WritingRunInput,
    requests: WritingRequest[],
    signal: AbortSignal,
  ): Promise<WritingReply> {
    const { request, recipient, plan, replay, taskId, consent } = input;
    if (consent) {
      const allowed = await this.ask<boolean>(signal, "approval", (decide) => ({
        ...consent,
        kind: "consent",
        id: crypto.randomUUID(),
        name: consent.path,
        decide,
      }));
      if (!allowed) throw "agentDeclined";
    }
    const contexts = plan?.contexts ??
      replay?.map((sent) => sent?.taskContext) ?? [request.taskContext];
    const completed: string[] = [];
    const combined = (text: string) => [...completed, text].filter(Boolean).join("\n\n");
    let calls = 0;
    let callLimit = input.callLimit;
    let batch = 0;

    const reserveCall = async (to: string) => {
      signal.throwIfAborted();
      if (callLimit !== undefined && calls >= callLimit) {
        const allowed = await this.ask<boolean>(signal, "paused", (decide) => ({
          kind: "calls",
          recipient: to,
          calls,
          completed: combined(""),
          decide,
        }));
        if (!allowed) throw "callLimit";
        callLimit++;
      }
      calls++;
    };
    const report = (change: (usage: WritingCallUsage) => Partial<WritingCallUsage>) => {
      const usage = this.getState().usage ?? noUsage;
      this.set({ usage: { ...usage, ...change(usage) } });
    };
    const tool = input.tool;
    let asked = request;
    const dispatch: WritingSender = async (outbound, options) => {
      const { toolOutcome } = this.getState();
      // What a tool brought is sent again with the request, the offer of the tool is not. The
      // outcome belongs to it even if the author allows no further call.
      if (toolOutcome && requests[batch] === asked) {
        requests[batch] = outbound;
        input.onRequests?.(requests);
      }
      await reserveCall(recipient);
      requests[batch] = tool && !toolOutcome ? asked : outbound;
      input.onRequests?.(requests);
      const reply = await input.send(outbound, options);
      this.answered = true;
      if (reply.usage) {
        const { totalTokens } = reply.usage;
        report((usage) => ({
          totalTokens: usage.totalTokens + totalTokens,
          reportedCalls: usage.reportedCalls + 1,
        }));
      }
      return reply;
    };
    const send = tool
      ? withWritingTool({
          transport: tool.transport,
          send: dispatch,
          plan: tool.plan,
          recipient,
          approve: (call) =>
            this.ask<boolean>(signal, "approval", (decide) => ({ ...call, kind: "tool", decide })),
          beforeCall: () => reserveCall(tool.plan.endpoint),
          record: (toolOutcome) => this.set({ toolOutcome }),
        })
      : dispatch;

    for (const [index, taskContext] of contexts.entries()) {
      batch = index;
      const instruction =
        contexts.length === 1
          ? request.instruction
          : `${request.instruction}\n\nThis is material batch ${index + 1} of ${contexts.length}. Answer using this batch as source. Write only the part supported by this batch, without a repeated introduction or conclusion. MINT combines the parts in order.`;
      const initial = replay?.[index] ?? { ...request, instruction, taskContext };
      const reply = await this.exchangeBatch(input, initial, signal, {
        fixed: !!replay?.[index],
        send: (outbound) => {
          asked = outbound;
          let streamed = "";
          return send(outbound, {
            taskId,
            signal,
            onDelta: (delta) => {
              if (signal.aborted) return;
              streamed += delta;
              this.set({ text: combined(input.readProgress?.(streamed) ?? streamed) });
            },
          });
        },
        answered: (outbound, usage) => {
          if (tool || outbound !== initial || !usage) return;
          report((total) => ({
            repeatedInputTokens: total.repeatedInputTokens + usage.inputTokens,
            repeatedCalls: total.repeatedCalls + 1,
          }));
        },
      });
      const read = input.readReply?.(reply, requests[index]?.taskContext) ?? reply;
      // An agent that wrote a draft into its task copy says little else in its reply.
      const output =
        request.responseFormat === "draft" && contexts.length > 1
          ? { ...read, text: read.taskCopy ?? read.text, taskCopy: undefined }
          : read;
      const text = combined(output.text);
      const ended = output.finishReason != null && output.finishReason !== "stop";
      if (index === contexts.length - 1 || ended) return { ...output, text };
      completed.push(output.text);
      this.set({ text });
    }
    throw "invalidRequest";
  }

  private async exchangeBatch(
    { plan, recipient, folder = null }: WritingRunInput,
    initial: WritingRequest,
    signal: AbortSignal,
    {
      fixed,
      send,
      answered,
    }: {
      /** A replay sends what the author approved before, so it cannot take on more material. */
      readonly fixed: boolean;
      readonly send: (request: WritingRequest) => Promise<WritingReply>;
      readonly answered: (request: WritingRequest, usage: WritingReply["usage"]) => void;
    },
  ): Promise<WritingReply> {
    let outbound = initial;
    while (true) {
      signal.throwIfAborted();
      const remainingBytes = plan?.limit && plan.limit - materialBytes(outbound);
      if (remainingBytes !== undefined && remainingBytes < 0) throw "materialCapacity";
      const reply = await send(outbound);
      const extra = requestedMaterial(reply);
      if (!extra) {
        answered(outbound, reply.usage);
        return reply;
      }
      const previous = outbound.taskContext?.materialDecisions ?? [];
      if (fixed || previous.some(({ name }) => name === extra.name))
        throw "unresolvedMaterialRequest";
      this.set({ text: "" });
      const decision = await this.ask<MaterialDecision>(signal, "approval", (decide) => ({
        ...extra,
        kind: "material",
        id: crypto.randomUUID(),
        recipient,
        folder,
        remainingBytes,
        decide,
      }));
      if (decision.outcome === "allowed")
        this.set({ approved: [...this.getState().approved, decision.material] });
      outbound = {
        ...outbound,
        taskContext: { ...outbound.taskContext, materialDecisions: [...previous, decision] },
      };
    }
  }
}

/** Material the recipient received over all batches of one attempt. */
export function sentContext(
  requests: readonly WritingRequest[],
  folderSearch?: true,
): TaskContext | undefined {
  if (requests.length <= 1) return requests[0]?.taskContext;
  return {
    materials: requests.flatMap(({ taskContext }) => taskContext?.materials ?? []),
    materialDecisions: requests.flatMap(({ taskContext }) => taskContext?.materialDecisions ?? []),
    folderSearch,
  };
}
