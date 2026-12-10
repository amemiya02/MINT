import diffSequence from "@jest/diff-sequences";
import { compareLines, rawLines } from "../tabs/line-diff.ts";
import type { FolderBatchJournal } from "./folder-batch-journal.ts";
import type { FolderChange } from "./folder-changes.ts";
import type { WritingMethod } from "./saved-writing-skills.ts";
import type { SourcePassage } from "./source-passages.ts";
import type { AttemptStatus } from "./writing-attempt.ts";
import type { AppliedWritingPreference, WritingPreference } from "./writing-preferences.ts";
import type { TaskContext, WritingRequest, WritingTurn } from "./writing-sender.ts";

export type EditStatus = "preview" | "applied" | "discarded" | "reverted" | "kept";

export interface ReviewRange {
  readonly from: number;
  readonly to: number;
  readonly located: boolean;
}

export interface SavedSuggestion {
  readonly id: number;
  readonly before: string;
  readonly after: string;
  readonly status: EditStatus;
  readonly appliedText?: string;
  readonly note?: string;
  /** Legacy marker used by reviews saved before section steps carried an ID. */
  readonly batchApplied?: boolean;
  readonly sectionBatch?: { readonly id: string; readonly index: number };
  readonly comments?: readonly (WritingTurn & { readonly id: number })[];
  readonly range: ReviewRange;
}

export interface WritingToolRecord {
  readonly name: string;
  readonly endpoint: string;
  readonly effect: "read" | "modify" | "send";
  readonly arguments?: string;
  readonly status: "done" | "denied" | "outside" | "failed";
}

export interface SavedTurn extends WritingTurn {
  readonly id?: string;
  readonly alternativeTo?: string;
  readonly skillInstruction?: string;
  readonly method?: WritingMethod;
  readonly baseline?: {
    readonly scope: "selection" | "document" | "instruction" | "folder";
    readonly requests: readonly WritingRequest[];
  };
  readonly status?: AttemptStatus;
  readonly preferences?: readonly AppliedWritingPreference[];
  readonly partial?: string;
  readonly material?: string;
  readonly context?: TaskContext;
  readonly searchFolder?: string;
  readonly recipient: string;
  readonly recipientId: string;
  readonly ignoredChanges?: boolean;
  readonly direct: boolean;
  readonly toolOutcome?: WritingToolRecord;
  readonly sourcePassages?: readonly SourcePassage[];
  readonly suggestions?: readonly SavedSuggestion[];
  readonly folderChanges?: readonly FolderChange[];
}

export interface SavedWritingTask {
  readonly version: 1;
  readonly id: string;
  readonly path: string | null;
  readonly folder?: string;
  readonly title: string;
  readonly updatedAt: number;
  readonly baseline: string;
  readonly origin: ReviewRange & { readonly text: string };
  readonly reading: { readonly anchor: number; readonly head: number; readonly top: number };
  readonly reviewScroll: number;
  readonly reviewSelection?: string;
  readonly showSource: boolean;
  readonly taskPreferences?: readonly WritingPreference[];
  readonly turns: readonly SavedTurn[];
  readonly folderJournal?: FolderBatchJournal;
  readonly pending?: Omit<SavedTurn, "reply" | "suggestions" | "direct" | "status">;
}

export interface WritingTasksPlatform {
  list(path: string | null, all?: boolean): Promise<SavedWritingTask[]>;
  listReviewsInFolder(folder: string): Promise<readonly SavedReviewLink[]>;
  create(task: SavedWritingTask): Promise<void>;
  update(task: SavedWritingTask, expectedUpdatedAt: number): Promise<void>;
  remove(id: string): Promise<void>;
  createTemporary(id: string): Promise<void>;
  removeTemporary(id: string): Promise<void>;
}

export interface SavedReviewLink {
  readonly id: string;
  readonly path: string;
  readonly title: string;
}

export type WritingTaskOpenResult = boolean | "temporary";

export interface WritingTaskOpenRequest {
  readonly task: SavedWritingTask;
  readonly returnToTab: number | undefined;
  readonly complete: (result: WritingTaskOpenResult) => void;
}

export function hasProposedEdits(task: SavedWritingTask) {
  return task.turns.some((turn) => !!turn.suggestions?.length);
}

interface OpenWritingReview {
  readonly tabId: number;
  readonly busy: boolean;
  readonly temporary: boolean;
  focus(returnToTab?: number): void;
  remove(): void;
}

const openReviews = new WeakMap<WritingTasksPlatform, Map<string, OpenWritingReview>>();

/** Each window keeps one composer per review, including across editor panes. */
export function openWritingReviews(tasks: WritingTasksPlatform) {
  const reviews = openReviews.get(tasks) ?? new Map<string, OpenWritingReview>();
  openReviews.set(tasks, reviews);
  return reviews;
}

const writes = new WeakMap<WritingTasksPlatform, Promise<void>>();
const openCheckpoints = new WeakMap<WritingTasksPlatform, Set<() => void>>();

/** Keep checkpoints ordered and let the desktop wait for them before closing its window. */
export function writeTaskCheckpoint(tasks: WritingTasksPlatform, update: () => Promise<void>) {
  const result = (writes.get(tasks) ?? Promise.resolve()).then(update);
  writes.set(
    tasks,
    result.catch(() => {}),
  );
  return result;
}

export function writingTaskWrites(tasks: WritingTasksPlatform) {
  return writes.get(tasks) ?? Promise.resolve();
}

export function registerTaskCheckpoint(tasks: WritingTasksPlatform, checkpoint: () => void) {
  const callbacks = openCheckpoints.get(tasks) ?? new Set<() => void>();
  openCheckpoints.set(tasks, callbacks);
  callbacks.add(checkpoint);
  return () => {
    callbacks.delete(checkpoint);
  };
}

export async function checkpointOpenWritingTasks(tasks: WritingTasksPlatform) {
  for (const checkpoint of openCheckpoints.get(tasks) ?? []) checkpoint();
  await writingTaskWrites(tasks);
}

/** Translate file offsets across a restart. Unchanged lines remain independent anchors. */
export function mapReviewRanges(before: string, after: string) {
  // A full rewrite can form one large hunk. Keep its outer anchors and bound
  // the character diff so opening a review cannot stall on unrelated text.
  const maxDetailedDiffLength = 4_096;
  const changes: { from: number; to: number; start: number; end: number }[] = [];
  let from = 0;
  let start = 0;
  let removed = "";
  let added = "";

  function finish() {
    if (!removed && !added) return;
    let prefix = 0;
    const shared = Math.min(removed.length, added.length);
    while (prefix < shared && removed[prefix] === added[prefix]) prefix++;
    let suffix = 0;
    while (suffix < shared - prefix && removed.at(-1 - suffix) === added.at(-1 - suffix)) suffix++;
    const leftEnd = removed.length - suffix;
    const rightEnd = added.length - suffix;
    let left = prefix;
    let right = prefix;
    function recordGap(length: number, nextLeft: number, nextRight: number) {
      if (left !== nextLeft || right !== nextRight) {
        changes.push({
          from: from + left,
          to: from + nextLeft,
          start: start + right,
          end: start + nextRight,
        });
      }
      left = nextLeft + length;
      right = nextRight + length;
    }
    if (leftEnd + rightEnd - 2 * prefix <= maxDetailedDiffLength) {
      diffSequence(
        leftEnd - prefix,
        rightEnd - prefix,
        (i, j) => removed.charCodeAt(i + prefix) === added.charCodeAt(j + prefix),
        (length, i, j) => recordGap(length, i + prefix, j + prefix),
      );
    }
    recordGap(0, leftEnd, rightEnd);
    from += removed.length;
    start += added.length;
    removed = "";
    added = "";
  }

  if (before !== after) {
    const beforeLines = rawLines(before);
    const afterLines = rawLines(after);
    const normalize = (line: string) => line.replace(/\r\n?/g, "\n");
    let i = 0;
    let j = 0;
    for (const line of compareLines(beforeLines.map(normalize), afterLines.map(normalize))) {
      if (line.kind === "removed") removed += beforeLines[i++] ?? "";
      else if (line.kind === "added") added += afterLines[j++] ?? "";
      else {
        finish();
        const prevLine = beforeLines[i++] ?? "";
        const nextLine = afterLines[j++] ?? "";
        // Fast-skip byte-identical lines without running prefix/suffix/diffSequence.
        if (prevLine === nextLine) {
          from += prevLine.length;
          start += nextLine.length;
        } else {
          removed = prevLine;
          added = nextLine;
          finish();
        }
      }
    }
    finish();
  }

  function point(offset: number, right: boolean) {
    // Binary search for the first change with `change.to >= offset` (O(log C)).
    let lo = 0;
    let hi = changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((changes[mid] as (typeof changes)[number]).to < offset) lo = mid + 1;
      else hi = mid;
    }
    // Check whether an insertion (from === to === offset) or range starts/covers `offset`.
    for (let idx = lo; idx < changes.length; idx++) {
      const {
        from: cFrom,
        to: cTo,
        start: cStart,
        end: cEnd,
      } = changes[idx] as (typeof changes)[number];
      if (offset < cFrom) break;
      if (offset === cFrom)
        return { offset: cFrom === cTo && right ? cEnd : cStart, located: true };
      if (offset < cTo) return { offset: right ? cStart : cEnd, located: false };
      if (offset === cTo) return { offset: cEnd, located: true };
    }
    const prev = lo > 0 ? changes[lo - 1] : undefined;
    const delta = prev ? prev.end - prev.to : 0;
    return { offset: offset + delta, located: true };
  }

  return {
    changes,
    point: (offset: number) => point(offset, true).offset,
    range({ from, to, located }: ReviewRange): ReviewRange {
      const start = point(from, from !== to);
      const end = point(to, from === to);
      return {
        from: start.offset,
        to: Math.max(start.offset, end.offset),
        located: located && start.located && end.located,
      };
    },
  };
}
