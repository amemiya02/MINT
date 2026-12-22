import type { Annotation, MintEditor, SharedDocument } from "@mint/editor";
import { Store } from "../ai/observable.ts";
import { comparedTarget, passageTarget } from "../ai/session/proposal-target.ts";
import { type WritingOutcome, WritingRun } from "../ai/session/writing-run.ts";
import { replyStatus } from "../ai/writing-attempt.ts";
import type { WritingRecipient } from "../ai/writing-recipients.ts";
import type { WritingReply, WritingRequest } from "../ai/writing-sender.ts";
import type { WritingAction } from "../ai/writing-skills.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import {
  type AnnotationResult,
  annotateFindings,
  applyAnnotationEdits,
  batchInstruction,
  batchResults,
  captureAnnotations,
  documentFindings,
  documentReviewInstruction,
} from "./annotation-review.ts";

export type AnnotationReviewKind = "batch" | "document";

/** Who receives a review request, and under which limits. */
export interface ReviewSend {
  readonly recipient: WritingRecipient;
  readonly label: string;
  readonly preferences: WritingRequest["preferences"];
  readonly callLimit?: number;
}

/** One sent review, as the list of writing tasks names it. */
export interface SentReview {
  readonly id: string;
  readonly recipient: string;
}

/** The document under review, reached through whichever of its views is open. */
export class ReviewedDocument {
  constructor(
    readonly store: TabStore,
    readonly id: number,
    readonly annotations: SharedDocument["annotations"],
  ) {}

  readonly tab = ({ tabs, activeId } = this.store.getState()) =>
    tabs.find((item) => item.id === activeId && item.documentId === this.id) ??
    tabs.find((item) => item.documentId === this.id);

  view() {
    const tab = this.tab();
    const editor = tab && this.store.editor(tab.id);
    return editor && { id: tab.id, editor };
  }
}

function sendReview(
  run: WritingRun,
  { recipient, label, preferences, callLimit }: ReviewSend,
  request: WritingRequest,
  read: (reply: WritingReply) => void,
  settle: (outcome: WritingOutcome) => void | Promise<void>,
) {
  const outbound = { ...request, preferences };
  return run.start(
    {
      send: recipient.send,
      request: outbound,
      // A review reads what the author saw in the form, so it cannot ask for more material.
      replay: [outbound],
      recipient: label,
      endpoint: recipient.kind === "model" ? recipient.endpoint : undefined,
      callLimit,
      readReply(reply) {
        if (replyStatus(reply) === "complete") read(reply);
        return reply;
      },
    },
    settle,
  );
}

/** Reads the whole document and leaves its findings as annotations. */
export class DocumentReview extends Store<{
  readonly sent: SentReview | null;
  readonly findings: number | null;
}> {
  readonly run = new WritingRun();

  constructor(private readonly document: ReviewedDocument) {
    super({ sent: null, findings: null });
  }

  async send(input: ReviewSend) {
    const view = this.document.view();
    if (!view || this.run.busy) return;
    const { annotations, store } = this.document;
    const original = view.editor.getText();
    const passage = passageTarget(view.editor, { from: 0, to: original.length });
    let findings: ReturnType<typeof documentFindings> = [];
    this.set({ sent: { id: crypto.randomUUID(), recipient: input.label }, findings: null });
    await sendReview(
      this.run,
      input,
      { instruction: documentReviewInstruction, selectedText: original.replace(/^\uFEFF/, "") },
      (reply) => {
        findings = documentFindings(reply);
      },
      (outcome) => {
        if (outcome.status !== "complete") return;
        // The view that sent the text may be closed by now. Another one shows the same document.
        const followed = store.editor(view.id) === view.editor;
        const editor = followed ? view.editor : this.document.view()?.editor;
        if (!editor) return;
        const entries = annotateFindings(
          findings,
          editor,
          followed ? passage : comparedTarget(editor, original),
        );
        annotations.addAll(entries, editor.getText());
        this.set({ findings: entries.length });
      },
    );
    passage.release?.();
  }

  close() {
    this.run.stop();
  }
}

/** Why an edit could not be applied. */
type Block = "disk" | "boundaries";

/** Answers selected annotations one by one: with a reply, a proposed edit or a question. */
export class AnnotationBatchReview extends Store<{
  readonly sent: SentReview | null;
  readonly results: readonly AnnotationResult[] | null;
  /** The action the results answer to. */
  readonly action: WritingAction;
  readonly blocked: Readonly<Partial<Record<string, Block>>>;
  readonly applying: boolean;
}> {
  readonly run = new WritingRun();
  /** The view whose changes the proposed edits follow. */
  private editor: MintEditor | null = null;

  constructor(private readonly document: ReviewedDocument) {
    super({ sent: null, results: null, action: "preview", blocked: {}, applying: false });
  }

  async send(items: readonly Annotation[], action: WritingAction, input: ReviewSend) {
    const view = this.document.view();
    if (!view || this.run.busy || this.getState().applying) return;
    this.release();
    const targets = captureAnnotations(view.editor, items);
    this.editor = view.editor;
    let results: readonly AnnotationResult[] = [];
    this.set({
      sent: { id: crypto.randomUUID(), recipient: input.label },
      results: null,
      action,
      blocked: {},
    });
    await sendReview(
      this.run,
      input,
      {
        instruction: batchInstruction(action === "comment"),
        annotationBatch: targets.map(({ sent }) => sent),
      },
      (reply) => {
        results = batchResults(reply, targets, action === "comment");
      },
      async ({ status }) => {
        for (const { sent, range } of targets) {
          const edits =
            status === "complete" &&
            results.some((item) => item.sent.id === sent.id && item.outcome.kind === "edit");
          if (!edits) range?.release();
        }
        if (status !== "complete") return;
        this.set({ results });
        if (action === "direct")
          await this.applyEdits(results.filter(({ outcome }) => outcome.kind === "edit"));
      },
    );
  }

  async apply(item: AnnotationResult) {
    if (this.run.busy || this.getState().applying) return;
    this.set({ applying: true });
    try {
      await this.applyEdits([item]);
    } finally {
      this.set({ applying: false });
    }
  }

  discard(item: AnnotationResult) {
    this.decide(new Set([item.sent.id]), "discarded");
  }

  close() {
    this.run.stop();
    this.release();
  }

  private async applyEdits(items: readonly AnnotationResult[]) {
    if (!items.length) return;
    const view = this.document.view();
    const ready = !!view && (await this.document.store.refreshDisk(view.id));
    // A view can close while the disk is being checked.
    const editor = ready ? this.document.view()?.editor : undefined;
    const applied = editor ? applyAnnotationEdits(editor, this.follow(editor, items)) : new Set();
    this.decide(applied, "applied");
    this.set({
      blocked: {
        ...this.getState().blocked,
        ...Object.fromEntries(
          items.map(({ sent: { id } }) => [
            id,
            applied.has(id) ? undefined : editor ? "boundaries" : "disk",
          ]),
        ),
      },
    });
  }

  /** When the view that followed the passages has closed, their annotations still know the place. */
  private follow(editor: MintEditor, items: readonly AnnotationResult[]) {
    if (editor !== this.editor) {
      this.release();
      const { annotations } = this.document;
      const ids = new Set(
        this.getState().results?.flatMap(({ sent, outcome }) =>
          outcome.kind === "edit" && outcome.status === "preview" ? [sent.id] : [],
        ),
      );
      const found = new Map(
        captureAnnotations(
          editor,
          annotations.getSnapshot().filter(({ id }) => ids.has(id)),
        ).map(({ sent, range }) => [sent.id, range]),
      );
      this.editor = editor;
      this.update((item) => ({ ...item, range: found.get(item.sent.id) }));
    }
    const wanted = new Set(items.map(({ sent }) => sent.id));
    return this.getState().results?.filter(({ sent }) => wanted.has(sent.id)) ?? [];
  }

  private decide(ids: ReadonlySet<unknown>, status: "applied" | "discarded") {
    this.update((item) => {
      if (!ids.has(item.sent.id) || item.outcome.kind !== "edit") return item;
      item.range?.release();
      return { ...item, range: undefined, outcome: { ...item.outcome, status } };
    });
  }

  private update(change: (item: AnnotationResult) => AnnotationResult) {
    this.set({ results: this.getState().results?.map(change) ?? null });
  }

  private release() {
    for (const { range } of this.getState().results ?? []) range?.release();
  }
}
