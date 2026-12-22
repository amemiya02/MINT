import type { EditorDialect, MintEditor } from "@mint/editor";
import type { Platform } from "../../platform/platform.ts";
import type { TabStore } from "../../tabs/tab-store.ts";
import { type FolderBatchJournal, reconcileFolderBatch } from "../folder-batch-journal.ts";
import {
  applyFolderChange,
  type FolderChange,
  type FolderChangeProblem,
  type FolderMutation,
  revertFolderBatch,
  writeFolderBatch,
} from "../folder-changes.ts";
import { Store } from "../observable.ts";
import { type SelectionEdit, selectionEdits } from "../selection-edits.ts";
import type { SourcePassage } from "../source-passages.ts";
import type { WritingPreference } from "../writing-preferences.ts";
import type { WritingRecipient } from "../writing-recipients.ts";
import type { WritingSelection } from "../writing-selection.ts";
import type { WritingRequest } from "../writing-sender.ts";
import type { SavedTurn, SavedWritingTask } from "../writing-tasks.ts";
import type { WritingToolPlan } from "../writing-tool-call.ts";
import { type Attempt, interruptedAttempt, replayable, type WritingTaskInput } from "./attempt.ts";
import { draftReader } from "./draft-reader.ts";
import { proposeFolderChanges } from "./folder-task.ts";
import { readOutcome } from "./read-outcome.ts";
import type { mapReviewRanges } from "./review-ranges.ts";
import {
  type Suggestion,
  SuggestionLedger,
  type SuggestionPlace,
  savedRange,
  type Turn,
} from "./suggestion-ledger.ts";
import { TaskRecorder } from "./task-recorder.ts";
import { sentContext, type WritingOutcome, WritingRun } from "./writing-run.ts";

export interface WritingOrigin extends WritingSelection {
  readonly id: string;
  readonly folder?: string;
}

type SentTurn = Omit<SavedTurn, "reply" | "suggestions" | "status">;

interface WritingSessionState {
  readonly title: string;
  readonly ready: boolean;
  readonly temporary: boolean;
  /** The message being answered. It joins the turns once it has an outcome. */
  readonly sending: Attempt | null;
  readonly attempt: Attempt | null;
  /** MINT is writing or reverting files of a folder task. */
  readonly changingFolder: boolean;
  readonly folderRevision: number;
  readonly saveFailed: boolean;
  readonly showSource: boolean;
  readonly reviewSelection?: string;
}

interface SessionOptions {
  readonly platform: Platform;
  readonly store: TabStore;
  readonly tabId: number;
  readonly origin: WritingOrigin;
  readonly dialect: () => EditorDialect;
}

/** MINT is answering a message or changing files, so nothing else may start in the session. */
export function isBusy({ sending, changingFolder }: WritingSessionState) {
  return !!sending || changingFolder;
}

/** What a later window needs to send this message again: every batch, not just those sent so far. */
function baselineOf(task: WritingTaskInput, sent: readonly WritingRequest[]) {
  const requests = task.alternativeTo ? undefined : replayable(task, sent);
  return requests && { scope: task.scope, requests };
}

const editKey = ({ from, to, before, after }: SelectionEdit) =>
  JSON.stringify([from, to, before, after]);

/**
 * One writing task in this window: its requests, suggestions and saved record. It belongs to a tab
 * rather than to a component, so it goes on while its panel is closed and ends with the tab.
 */
export class WritingSession extends Store<WritingSessionState> {
  readonly run = new WritingRun();
  readonly ledger: SuggestionLedger;
  readonly origin: WritingOrigin;
  readonly tabId: number;
  reviewScroll = 0;
  taskPreferences: readonly WritingPreference[] = [];

  private readonly recorder: TaskRecorder;
  private readonly unsubscribe: (() => void)[] = [];
  private reading: ReturnType<MintEditor["captureReadingPosition"]> | null = null;
  private sent: { readonly turn: SentTurn; readonly requests: readonly WritingRequest[] } | null =
    null;
  /** The file step a crash would interrupt. The record holds it until the turn is saved. */
  private folderJournal: FolderBatchJournal | undefined;
  /** Edits of earlier attempts at the same message, so a retry proposes only what is new. */
  private readonly seen = new WeakMap<object, Set<string>>();
  private checkingDisk = false;
  private temporaryCopy = false;
  private closed: SavedWritingTask | null = null;
  /** Follows Save As. The tab is already gone from the store when the last snapshot is taken. */
  private path: string | null;

  constructor(
    private readonly options: SessionOptions,
    saved?: SavedWritingTask,
  ) {
    super({
      title: saved?.title ?? "",
      ready: !saved,
      temporary: false,
      sending: null,
      attempt: null,
      changingFolder: false,
      folderRevision: 0,
      saveFailed: false,
      showSource: saved?.showSource ?? false,
      reviewSelection: saved?.reviewSelection,
    });
    const { platform, store, tabId, origin } = options;
    this.tabId = tabId;
    this.origin = origin;
    this.path = store.getState().tabs.find(({ id }) => id === tabId)?.path ?? null;
    this.reviewScroll = saved?.reviewScroll ?? 0;
    this.taskPreferences = saved?.taskPreferences ?? [];
    this.ledger = new SuggestionLedger(origin.editor);
    this.recorder = new TaskRecorder(
      platform.writingTasks,
      () => this.closed ?? this.snapshot(),
      (written) => this.set({ saveFailed: !written }),
      saved?.updatedAt,
    );
    this.unsubscribe.push(
      origin.editor.subscribe((event) => {
        if (event.type === "rangeHistory") this.ledger.followHistory(event);
        if (event.type === "change" || event.type === "selection" || event.type === "scroll")
          this.touch();
      }),
      store.subscribe(() => {
        const tab = store.getState().tabs.find(({ id }) => id === tabId);
        if (!tab) this.close();
        else if (tab.path !== this.path) {
          this.path = tab.path;
          this.save();
        }
      }),
    );
    if (origin.folder)
      this.unsubscribe.push(
        store.registerCloseGuard(tabId, async () => !this.getState().changingFolder),
      );
  }

  get busy() {
    return isBusy(this.getState());
  }

  get temporary() {
    return this.getState().temporary;
  }

  get recorded() {
    return this.recorder.created;
  }

  /** Bring back the turns of a saved task, after finishing what an interrupted folder change left. */
  async restore(saved: SavedWritingTask, mapper: ReturnType<typeof mapReviewRanges>) {
    const turns = saved.folderJournal
      ? await reconcileFolderBatch(this.options.platform, saved.folderJournal, saved.turns)
      : saved.pending
        ? // Earlier versions kept the message being answered apart from the finished turns.
          [
            ...saved.turns,
            { ...saved.pending, reply: "", direct: false, status: "interrupted" as const },
          ]
        : saved.turns;
    if (this.closed) return;
    this.ledger.restore(turns, mapper);
    this.set({
      ready: true,
      attempt: interruptedAttempt(turns.at(-1), this.origin.editor, () =>
        savedRange(this.origin.range),
      ),
    });
  }

  setTemporary(temporary: boolean) {
    this.set({ temporary });
  }

  readonly setShowSource = (showSource: boolean) => {
    this.set({ showSource });
    this.touch();
  };

  setReviewSelection(reviewSelection: string | undefined) {
    this.set({ reviewSelection });
    this.touch();
  }

  /** Save the reading position and other small changes in a while. */
  touch() {
    if (this.recordable) this.recorder.touch();
  }

  /** Save now, after a decision of the author. */
  save() {
    if (this.recordable && this.recorder.created) void this.recorder.save().catch(() => {});
  }

  flush() {
    this.recorder.flush();
  }

  captureReading() {
    this.reading ??= this.origin.editor.captureReadingPosition();
  }

  restoreReading() {
    this.reading?.restore();
    this.reading?.release();
    this.reading = null;
  }

  stop() {
    this.run.stop();
  }

  /** Send a message and settle its reply into the task. Resolves to whether it was completed. */
  async send(
    task: WritingTaskInput,
    connection: WritingRecipient,
    recipient: string,
    tool?: WritingToolPlan,
  ): Promise<boolean> {
    if (this.busy || this.checkingDisk || this.closed) return false;
    const previous = this.getState();
    const { request } = task;
    const id = crypto.randomUUID();
    const instruction = task.authorInstruction ?? request.instruction;
    const sending: Attempt = {
      id,
      task,
      tool,
      recipientId: connection.id,
      recipient,
      status: "working",
      failure: null,
      decisions: 0,
    };
    this.sent = {
      requests: [],
      turn: {
        id,
        alternativeTo: task.alternativeTo,
        instruction,
        skillInstruction:
          task.authorInstruction && !task.alternativeTo && !task.fillPage
            ? request.instruction
            : undefined,
        method: task.method,
        preferences: request.preferences,
        material: request.selectedText ?? request.taskContext?.currentDraft?.text,
        context: request.taskContext,
        searchFolder: task.searchFolder ?? undefined,
        recipient,
        recipientId: connection.id,
        direct: task.action === "direct",
      },
    };
    if (previous.attempt?.task.target !== task.target) previous.attempt?.task.target?.release?.();
    this.set({ title: previous.title || instruction, sending });
    if (!previous.temporary && !this.recorder.created) {
      // A task that cannot be recorded is not sent: its reply would have nowhere to go.
      try {
        await this.recorder.save();
      } catch {
        this.sent = null;
        this.set({ title: previous.title, sending: null });
        return false;
      }
      if (this.closed) return false;
    }
    const drafting =
      request.responseFormat === "draft" ? draftReader(this.options.dialect()) : undefined;
    let completed = false;
    await this.run.start(
      {
        send: async (outbound, options) => {
          await this.keepTemporaryCopy(connection);
          return connection.send(
            drafting?.outbound(outbound) ?? this.outbound(outbound, task, connection),
            options,
          );
        },
        request,
        recipient,
        endpoint: connection.kind === "model" ? connection.endpoint : undefined,
        folder: task.searchFolder,
        taskId: this.origin.id,
        plan: task.plan,
        replay: task.replay,
        callLimit: task.callLimit,
        tool: tool && { transport: this.options.platform.sendMcpRequest, plan: tool },
        readProgress: drafting?.progress,
        readReply:
          drafting &&
          ((reply, context) => {
            // Only the draft itself may go on the page, not what the agent says about it.
            if (task.fillPage && reply.taskCopy === null) throw "invalidReply";
            return drafting.read(reply, context);
          }),
        onRequests: (requests) => {
          if (!this.sent) return;
          this.sent = {
            requests: [...requests],
            turn: {
              ...this.sent.turn,
              context: sentContext(requests, request.taskContext?.folderSearch),
            },
          };
          this.save();
        },
      },
      async (outcome, signal) => {
        if (this.closed) return;
        const repeated = previous.attempt?.task.request === request ? previous.attempt.id : null;
        completed = await this.settle(sending, connection, outcome, signal, {
          sourcePassages: drafting?.passages,
          repeated,
        });
      },
    );
    return completed;
  }

  private async keepTemporaryCopy({ kind }: WritingRecipient) {
    if (!this.getState().temporary || kind !== "agent" || this.temporaryCopy) return;
    this.temporaryCopy = true;
    await this.options.platform.writingTasks.createTemporary(this.origin.id);
  }

  /** Only an agent with a task copy edits the document itself; others receive it as selected text. */
  private outbound(request: WritingRequest, task: WritingTaskInput, connection: WritingRecipient) {
    const { currentDraft, ...context } = request.taskContext ?? {};
    if (task.scope !== "document" || task.action === "comment" || !currentDraft) return request;
    if (connection.kind === "agent" && connection.access === "taskCopy") return request;
    return { ...request, selectedText: currentDraft.text, taskContext: context };
  }

  private async settle(
    sending: Attempt,
    connection: WritingRecipient,
    outcome: WritingOutcome,
    signal: AbortSignal,
    {
      sourcePassages,
      repeated,
    }: { readonly sourcePassages?: readonly SourcePassage[]; readonly repeated: string | null },
  ): Promise<boolean> {
    const { task } = sending;
    const sent = this.sent;
    if (!sent) return false;
    const { rewrite } = task;
    const { reply, failure, complete, text, replacement, answer, partial } = readOutcome(
      task,
      connection,
      outcome,
    );
    let { status } = outcome;

    const seen = this.seenEdits(task);
    const isRetry = seen.size > 0;
    const base = rewrite?.current ?? task.target?.text;
    const edits =
      replacement === undefined || base === undefined
        ? undefined
        : selectionEdits(base, replacement);
    const newEdits = edits?.filter((edit) => !seen.has(editKey(edit)));
    for (const edit of newEdits ?? []) seen.add(editKey(edit));

    if (rewrite) {
      const isNew = !!newEdits?.length || (complete && !edits?.length);
      if (replacement !== undefined) {
        if (isNew) this.ledger.rewrite(rewrite, rewrite.current, replacement);
      } else if (complete) this.ledger.comment(rewrite, task.request.instruction, text);
    }
    let suggestions: Suggestion[] | undefined;
    if (!rewrite && newEdits && task.target) {
      suggestions = this.ledger.propose(newEdits, task.target.locate);
      if (complete && task.action === "direct" && !isRetry && suggestions.length)
        suggestions = await this.applyDirectly(suggestions, signal);
    }
    let folderChanges: readonly FolderChange[] | undefined;
    if (task.folder && reply && (complete || reply.fileChanges?.length)) {
      folderChanges = proposeFolderChanges(
        task.folder,
        task.request,
        reply,
        this.options.dialect(),
      );
      if (complete && task.action === "direct" && task.request.folderWriteTargets)
        folderChanges = await this.changeFiles(
          "write",
          { ...sent.turn, reply: text, folderChanges, status: "interrupted" },
          this.ledger.turns.length,
          { signal },
        );
    }
    if (this.closed) return false;
    if (signal.aborted) status = "stopped";
    const onPage = status === "complete" && !!task.fillPage?.(text);
    this.sent = null;
    // A repeated message replaces an attempt that brought nothing.
    const last = this.ledger.turns.at(-1);
    if (last?.id && last.id === repeated && !last.reply && !last.partial && !last.toolOutcome)
      this.ledger.remove(last.id);
    // A new message that asks for too much stays in the composer instead.
    const undelivered = failure?.capacity && !failure.arrived && !repeated;
    if (partial || (!rewrite && (!undelivered || replacement !== undefined)))
      this.ledger.put({
        ...sent.turn,
        baseline: baselineOf(task, sent.requests),
        direct: task.fillPage ? onPage : sent.turn.direct,
        toolOutcome: this.run.getState().toolOutcome ?? undefined,
        sourcePassages: complete && sourcePassages?.length ? sourcePassages : undefined,
        reply: rewrite ? "" : answer,
        ignoredChanges: reply?.ignoredChanges,
        folderChanges,
        suggestions,
        status,
        partial,
      });
    this.folderJournal = undefined;
    this.set({
      sending: null,
      attempt: {
        ...sending,
        task: { ...task, replay: replayable(task, sent.requests) },
        status,
        failure,
        decisions: task.fillPage
          ? Number(complete && !onPage)
          : ((suggestions ?? folderChanges)?.filter(({ status }) => status === "preview").length ??
            0),
        folderChangeCount: folderChanges?.filter(({ status }) =>
          task.action === "direct" ? status === "applied" : status !== "outside",
        ).length,
      },
    });
    this.save();
    return status === "complete";
  }

  private async applyDirectly(suggestions: Suggestion[], signal: AbortSignal) {
    const fresh = await this.refreshDisk();
    if (!fresh || this.closed || signal.aborted) return suggestions;
    const target = this.origin.range.current();
    const { anchor, head } = this.origin.editor.getSelection();
    const stillAtTarget =
      this.options.store.getState().activeId === this.tabId &&
      Math.min(anchor, head) === target.from &&
      Math.max(anchor, head) === target.to;
    return this.ledger.apply(suggestions, stillAtTarget ? target : undefined);
  }

  /** Read the document from disk first, so an edit never lands on text another program replaced. */
  private async refreshDisk() {
    try {
      return await this.options.store.refreshDisk(this.tabId);
    } catch {
      return false;
    }
  }

  /** Run one author decision at a time, on text that matches the disk. */
  private async decide<Result>(refused: Result, act: () => Result): Promise<Result> {
    if (this.busy || this.checkingDisk || this.closed) return refused;
    this.checkingDisk = true;
    try {
      if (!(await this.refreshDisk()) || this.closed) return refused;
      const result = act();
      this.save();
      return result;
    } finally {
      this.checkingDisk = false;
    }
  }

  accept(place: SuggestionPlace, compared: string) {
    return this.decide(false, () => this.ledger.accept(place, compared));
  }

  discard(place: SuggestionPlace) {
    if (this.busy || this.checkingDisk) return false;
    this.ledger.discard(place);
    this.save();
    return true;
  }

  keep(suggestion: Suggestion) {
    if (this.busy || this.checkingDisk) return;
    this.ledger.keep(suggestion.range);
    this.save();
  }

  /** Accept the proposals of one section, unless the text changed since the author looked at it. */
  acceptAll(places: readonly SuggestionPlace[], draft: string) {
    return this.decide(0, () =>
      this.origin.editor.getText() === draft
        ? this.ledger.acceptAll(places, () => this.reading?.restore({ scroll: false }))
        : 0,
    );
  }

  /** Resolves to whether the author has to compare something before it can be reverted. */
  revert(suggestions: readonly Suggestion[], compared?: string) {
    return this.decide(true, () => this.ledger.revert(suggestions, compared).needsComparison);
  }

  updateSuggestion(place: SuggestionPlace, update: Partial<Suggestion>) {
    this.ledger.update(place, update);
    this.save();
  }

  /** Record what the author decided about one file. */
  decideFile(turn: Turn, position: number, status: FolderChange["status"]) {
    const decided = { status, result: undefined, undoResult: undefined, current: undefined };
    const folderChanges = turn.folderChanges?.map((change, index) =>
      index === position ? { ...change, ...decided } : change,
    );
    this.ledger.put({ ...turn, folderChanges });
    this.save();
  }

  /** Write one proposed file. Resolves to what stands in the way, if anything does. */
  async applyFile(turn: Turn, position: number): Promise<FolderChangeProblem | undefined> {
    const change = turn.folderChanges?.[position];
    if (!change || !this.origin.folder || this.busy || this.checkingDisk) return;
    const { platform, store } = this.options;
    this.set({ changingFolder: true });
    const result = await applyFolderChange(platform, store, this.origin.folder, change);
    this.set({ changingFolder: false, folderRevision: this.getState().folderRevision + 1 });
    if (result !== "applied") return result;
    this.decideFile(turn, position, result);
  }

  /** Write the rest of a folder batch, or put files back as they were before it. */
  async changeFolder(turnIndex: number, operation: "write" | "revert", position?: number) {
    const turn = this.ledger.saved()[turnIndex];
    const live = this.ledger.turns[turnIndex];
    if (!turn || !live || this.busy || this.checkingDisk) return;
    const folderChanges = await this.changeFiles(operation, turn, turnIndex, { position });
    this.folderJournal = undefined;
    if (this.closed) return;
    this.ledger.put({ ...live, folderChanges });
    this.save();
  }

  private async changeFiles(
    operation: "write" | "revert",
    turn: SavedTurn,
    turnIndex: number,
    { position, signal }: { readonly position?: number; readonly signal?: AbortSignal },
  ) {
    const { platform, store } = this.options;
    const root = this.origin.folder ?? "";
    const changes = turn.folderChanges ?? [];
    // Each file is written only after the journal that can explain it after a crash.
    const save = async (folderChanges: readonly FolderChange[], mutation: FolderMutation) => {
      const progress = { ...turn, folderChanges: [...folderChanges] };
      this.folderJournal = { turn: progress, turnIndex, operation, mutation };
      if (!this.temporary) await this.recorder.save();
    };
    this.set({ changingFolder: true });
    try {
      return operation === "write"
        ? await writeFolderBatch(platform, store, root, changes, signal, save)
        : await revertFolderBatch(platform, store, root, changes, position, save);
    } finally {
      const { folderRevision } = this.getState();
      this.set({ changingFolder: false, folderRevision: folderRevision + 1 });
    }
  }

  async discardTemporaryCopy() {
    if (this.temporaryCopy)
      await this.options.platform.writingTasks.removeTemporary(this.origin.id);
    this.temporaryCopy = false;
  }

  /** End the session. What it received so far is recorded while the editor can still be read. */
  close() {
    this.end(this.recordable && this.recorder.created);
  }

  /** End the session without another save, after the author deleted its record. */
  forget() {
    this.end(false);
  }

  private end(save: boolean) {
    if (this.closed) return;
    this.closed = this.snapshot();
    if (save) void this.recorder.save().catch(() => {});
    this.run.stop();
    for (const stop of this.unsubscribe) stop();
    this.reading?.release();
    this.getState().attempt?.task.target?.release?.();
    this.ledger.release();
    this.origin.range.release();
  }

  private get recordable() {
    const { temporary, title, ready } = this.getState();
    return !temporary && ready && !!title && !this.closed;
  }

  private seenEdits(task: WritingTaskInput) {
    const key = task.target ?? task.request;
    const seen = this.seen.get(key) ?? new Set<string>();
    this.seen.set(key, seen);
    return seen;
  }

  private snapshot(): SavedWritingTask {
    const { editor, range, text, id, folder } = this.origin;
    const { title, showSource, reviewSelection } = this.getState();
    const turns = this.ledger.saved();
    if (this.sent) {
      const { turn, requests } = this.sent;
      const task = this.getState().sending?.task;
      const partial = this.run.getState().text;
      if (task && (!task.rewrite || partial))
        turns.push({
          ...turn,
          reply: "",
          partial,
          status: "interrupted",
          toolOutcome: this.run.getState().toolOutcome ?? undefined,
          baseline: baselineOf(task, requests),
        });
    }
    return {
      version: 1,
      id,
      path: this.path,
      folder,
      title,
      updatedAt: Date.now(),
      baseline: editor.getText(),
      origin: { ...savedRange(range), text },
      reading: this.reading?.current() ?? {
        ...editor.getSelection(),
        top: editor.getVisibleRange().from,
      },
      reviewScroll: this.reviewScroll,
      reviewSelection,
      showSource,
      taskPreferences: this.taskPreferences.length ? this.taskPreferences : undefined,
      folderJournal: this.folderJournal,
      turns,
    };
  }
}
