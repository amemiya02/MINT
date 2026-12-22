import type { MintEditor } from "@mint/editor";
import type { MaterialPlan } from "../MaterialCapacity.tsx";
import type { WritingMethod } from "../saved-writing-skills.ts";
import type { AttemptStatus } from "../writing-attempt.ts";
import type { WritingRequest } from "../writing-sender.ts";
import type { WritingAction } from "../writing-skills.ts";
import type { ReviewRange, SavedTurn } from "../writing-tasks.ts";
import type { WritingToolPlan } from "../writing-tool-call.ts";
import type { FolderSnapshot } from "./folder-task.ts";
import { comparedTarget, type ProposalTarget } from "./proposal-target.ts";
import type { SuggestionPlace } from "./suggestion-ledger.ts";
import type { WritingFailure } from "./writing-failure.ts";
import type { WritingScope } from "./writing-request.ts";

/** Everything needed to send one message, and to send it again. */
export interface WritingTaskInput {
  readonly request: WritingRequest;
  /** What the author typed, when a skill turned it into a longer instruction. */
  readonly authorInstruction?: string;
  readonly method?: WritingMethod;
  readonly action: WritingAction;
  readonly scope: WritingScope;
  readonly plan?: MaterialPlan;
  readonly target?: ProposalTarget;
  readonly folder?: FolderSnapshot;
  readonly searchFolder: string | null;
  readonly callLimit?: number;
  readonly alternativeTo?: string;
  readonly replay?: readonly WritingRequest[];
  readonly rewrite?: SuggestionPlace & { readonly current: string };
  /** Puts a finished draft on the blank page it was asked for, if the page is still blank. */
  readonly fillPage?: (draft: string) => boolean;
}

export interface Attempt {
  readonly id: string;
  readonly task: WritingTaskInput;
  /** Offered with the message, and offered again only if the message never arrived. */
  readonly tool?: WritingToolPlan;
  readonly recipientId: string;
  readonly recipient: string;
  readonly status: AttemptStatus;
  readonly failure: WritingFailure | null;
  /** Decisions this attempt left for the author. */
  readonly decisions: number;
  readonly folderChangeCount?: number;
}

/**
 * The requests of an attempt, if every batch reached the connection and can be sent again. One
 * sent again carries what happened since, such as the outcome of its tool.
 */
export function replayable(task: WritingTaskInput, requests: readonly WritingRequest[]) {
  if (task.replay) return task.replay.map((request, batch) => requests[batch] ?? request);
  return requests.length === (task.plan?.contexts.length ?? 1) ? requests : undefined;
}

/** The last message of a saved task, ready to be sent again if it never got its whole reply. */
export function interruptedAttempt(
  turn: SavedTurn | undefined,
  editor: MintEditor,
  passage: () => ReviewRange,
): Attempt | null {
  const first = turn?.baseline?.requests[0];
  if (!turn?.id || !turn.baseline || !first || (turn.status ?? "complete") === "complete")
    return null;
  if (turn.folderChanges || first.folderDocuments) return null;
  const { scope, requests } = turn.baseline;
  const text = scope === "document" ? first.taskContext?.currentDraft?.text : first.selectedText;
  const action = turn.method?.action ?? (turn.direct ? "direct" : "comment");
  return {
    id: turn.id,
    recipientId: turn.recipientId,
    recipient: turn.recipient,
    status: turn.status ?? "interrupted",
    failure: null,
    decisions: 0,
    task: {
      request: first,
      authorInstruction: turn.instruction === first.instruction ? undefined : turn.instruction,
      method: turn.method,
      // The author last saw this text in an earlier session: show the edit before applying it.
      action: action === "direct" ? "preview" : action,
      scope,
      target:
        text === undefined || action === "comment"
          ? undefined
          : comparedTarget(editor, text, scope === "selection" ? passage : undefined),
      searchFolder: turn.searchFolder ?? null,
      replay: requests,
    },
  };
}
