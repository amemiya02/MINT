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
  /** Whether a document has tasks of its own. Answers without reading their records. */
  has(path: string): Promise<boolean>;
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

/** How many proposed edits and file changes still wait for the author's decision. */
export function openDecisions(
  turns: readonly {
    readonly suggestions?: readonly { readonly status: string }[];
    readonly folderChanges?: readonly { readonly status: string }[];
  }[],
) {
  return turns.reduce(
    (total, { suggestions, folderChanges }) =>
      total +
      ((suggestions ?? folderChanges)?.filter(({ status }) => status === "preview").length ?? 0),
    0,
  );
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
