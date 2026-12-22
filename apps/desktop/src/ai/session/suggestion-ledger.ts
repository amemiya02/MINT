import type { EditorEvent, MintEditor, TextRange } from "@mint/editor";
import { Store } from "../observable.ts";
import type { SelectionEdit } from "../selection-edits.ts";
import type { ReviewRange, SavedSuggestion, SavedTurn } from "../writing-tasks.ts";
import type { mapReviewRanges } from "./review-ranges.ts";

type TrackedRange = ReturnType<MintEditor["trackRange"]>;
type TrackOptions = Parameters<MintEditor["trackRange"]>[1];

export type Suggestion = Omit<SavedSuggestion, "range"> & { readonly range: TrackedRange };

export interface Turn extends Omit<SavedTurn, "suggestions"> {
  readonly suggestions?: readonly Suggestion[];
}

export interface SuggestionPlace {
  readonly turn: number;
  readonly position: number;
}

const proposedEdit: TrackOptions = { followReplacedEdges: true };

export function savedRange(range: TrackedRange): ReviewRange {
  return { ...range.current(), located: range.hasBoundaries() };
}

/** Track a range from an earlier session. A range that was not found again never has boundaries. */
function restoreRange(
  editor: MintEditor,
  range: ReviewRange,
  options?: TrackOptions,
): TrackedRange {
  const tracked = editor.trackRange(range, options);
  return { ...tracked, hasBoundaries: () => range.located && tracked.hasBoundaries() };
}

export function currentText({ range }: Suggestion, draft: string) {
  const { from, to } = range.current();
  return draft.slice(from, to);
}

export function reviewStatus(suggestion: Suggestion, draft: string) {
  return suggestion.batchApplied &&
    suggestion.status === "applied" &&
    currentText(suggestion, draft) === suggestion.before
    ? "preview"
    : suggestion.status;
}

/** An edit MINT made for the author that is still in the text. */
export function isApplied(suggestion: Suggestion, draft: string) {
  return (
    suggestion.status === "applied" &&
    suggestion.appliedText !== undefined &&
    (!suggestion.range.hasBoundaries() || currentText(suggestion, draft) !== suggestion.before)
  );
}

function overlaps(a: TextRange, b: TextRange) {
  return a.from === a.to || b.from === b.to
    ? a.from <= b.to && b.from <= a.to
    : a.from < b.to && b.from < a.to;
}

/** The ranges that share no text and no start with another one, in the order of the document. */
export function independent<Range extends TextRange>(ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((left, right) => left.from - right.from);
  let end = -1;
  return sorted.filter(({ from, to }, index) => {
    const overlapsEarlier = from < end || from === sorted[index - 1]?.from;
    end = Math.max(end, to);
    const next = sorted[index + 1]?.from;
    return !overlapsEarlier && (next === undefined || (next >= to && next !== from));
  });
}

/** The turns of one task and the live position of every suggestion in them. All changes are synchronous. */
export class SuggestionLedger extends Store<{ readonly turns: readonly Turn[] }> {
  private readonly tracked = new Set<TrackedRange>();

  constructor(private readonly editor: MintEditor) {
    super({ turns: [] });
  }

  get turns() {
    return this.getState().turns;
  }

  restore(turns: readonly SavedTurn[], mapper: ReturnType<typeof mapReviewRanges>) {
    this.set({
      turns: turns.map((turn) => ({
        ...turn,
        suggestions: turn.suggestions?.map((item) => ({
          ...item,
          range: this.track(
            restoreRange(
              this.editor,
              mapper.range(item.range),
              item.status === "preview" ? proposedEdit : undefined,
            ),
          ),
        })),
      })),
    });
  }

  saved(): SavedTurn[] {
    return this.turns.map((turn) => ({
      ...turn,
      suggestions: turn.suggestions?.map((item) => ({ ...item, range: savedRange(item.range) })),
    }));
  }

  /** Add a turn, or replace the one with the same id. */
  put(turn: Turn) {
    const known = turn.id !== undefined && this.turns.some(({ id }) => id === turn.id);
    this.set({
      turns: known
        ? this.turns.map((item) => (item.id === turn.id ? turn : item))
        : [...this.turns, turn],
    });
  }

  remove(id: string) {
    this.set({ turns: this.turns.filter((turn) => turn.id !== id) });
  }

  /** Track proposed edits, given where the text they were made for stands now. */
  propose(edits: readonly SelectionEdit[], locate: (edit: SelectionEdit) => ReviewRange) {
    return edits.map(
      (edit): Suggestion => ({
        id: edit.from,
        before: edit.before,
        after: edit.after,
        range: this.track(restoreRange(this.editor, locate(edit), proposedEdit)),
        status: "preview",
      }),
    );
  }

  /** Apply the edits whose text is unchanged. The others stay proposals. */
  apply(suggestions: readonly Suggestion[], collapseSelection?: TextRange): Suggestion[] {
    const draft = this.editor.getText();
    const applicable = suggestions.filter(
      (item) => item.range.hasBoundaries() && currentText(item, draft) === item.before,
    );
    const inserted = this.editor.replaceRanges(
      applicable.map(({ range, after }) => ({ ...range.current(), text: after })),
      { collapseSelection, lineEndings: "match" },
    );
    const edited = this.editor.getText();
    return suggestions.map((item) => {
      const range = inserted[applicable.indexOf(item)];
      return range ? this.applied(item, range, edited) : item;
    });
  }

  /**
   * Put back the text from before the given edits. Returns whether some of them need the author to
   * compare first, because the text changed again or a later edit covers it.
   */
  revert(suggestions: readonly Suggestion[], compared?: string): { needsComparison: boolean } {
    const draft = this.editor.getText();
    let needsComparison = false;
    const later: TextRange[] = [];
    const replacements: (TextRange & { text: string; range: TrackedRange })[] = [];
    // If two turns touched the same text, consider the latest edit first.
    for (const suggestion of suggestions.toReversed()) {
      const { appliedText, range, before } = suggestion;
      if (!this.tracked.has(range) || !isApplied(suggestion, draft)) continue;
      const place = range.current();
      const covered = later.some((other) => overlaps(place, other));
      later.push(place);
      if (
        covered ||
        !range.hasBoundaries() ||
        currentText(suggestion, draft) !== (compared ?? appliedText)
      )
        needsComparison = true;
      else replacements.push({ ...place, text: before, range });
    }
    if (replacements.length) {
      replacements.sort((left, right) => left.from - right.from);
      this.editor.replaceRanges(replacements, { lineEndings: "preserve" });
      this.settle(
        replacements.map(({ range }) => range),
        "reverted",
      );
    }
    return { needsComparison };
  }

  /** The author keeps the text as it is now, instead of reverting the edit. */
  keep(range: TrackedRange) {
    if (this.tracked.has(range)) this.settle([range], "kept");
  }

  discard(place: SuggestionPlace) {
    this.update(place, { status: "discarded", batchApplied: false, sectionBatch: undefined });
  }

  /** A new version of a proposal that is still open, made for the text as it was `current`. */
  rewrite(place: SuggestionPlace, current: string, after: string) {
    if (this.isOpen(place)) this.update(place, { before: current, after });
  }

  /** An answer about a proposal that is still open. */
  comment(place: SuggestionPlace, instruction: string, reply: string) {
    if (!this.isOpen(place)) return;
    const comments = this.at(place)?.comments ?? [];
    this.update(place, { comments: [...comments, { id: comments.length, instruction, reply }] });
  }

  /** Accept one proposal, if the text is still what the author compared it with. */
  accept(place: SuggestionPlace, compared: string): boolean {
    const suggestion = this.at(place);
    if (!suggestion?.range.hasBoundaries()) return false;
    const range = suggestion.range.current();
    if (currentText(suggestion, this.editor.getText()) !== compared) return false;
    const accepted = { ...suggestion, batchApplied: false, sectionBatch: undefined };
    if (compared === suggestion.after) {
      this.update(place, { ...accepted, status: "applied" });
      return true;
    }
    const [inserted] = this.editor.replaceRanges([{ ...range, text: suggestion.after }], {
      collapseSelection: range,
      lineEndings: "match",
    });
    this.update(
      place,
      inserted
        ? this.applied({ ...accepted, before: compared }, inserted, this.editor.getText())
        : { ...accepted, status: "applied" },
    );
    return true;
  }

  /** Accept several proposals as one undo step. Overlapping proposals stay for the author to compare. */
  acceptAll(places: readonly SuggestionPlace[], beforeEdit: () => void): number {
    const draft = this.editor.getText();
    const replacements = independent(
      places.flatMap((place) => {
        const item = this.at(place);
        return item &&
          !item.note &&
          reviewStatus(item, draft) === "preview" &&
          item.range.hasBoundaries() &&
          currentText(item, draft) === item.before
          ? [{ ...item.range.current(), text: item.after, item }]
          : [];
      }),
    );
    if (!replacements.length) return 0;
    beforeEdit();
    const id = crypto.randomUUID();
    const ranges = this.editor.replaceRanges(replacements, { lineEndings: "match", historyId: id });
    const edited = this.editor.getText();
    const updates = new Map<Suggestion, Suggestion>();
    for (const [index, { item }] of replacements.entries()) {
      const range = ranges[index];
      if (range)
        updates.set(item, {
          ...this.applied(item, range, edited),
          batchApplied: false,
          sectionBatch: { id, index },
        });
    }
    this.replace(updates);
    return updates.size;
  }

  /** Undo and redo of an accepted section move its suggestions back and forth with the text. */
  followHistory({ id, direction, ranges }: Extract<EditorEvent, { type: "rangeHistory" }>) {
    const undoing = direction === "undo";
    const draft = this.editor.getText();
    const updates = new Map<Suggestion, Suggestion>();
    for (const item of this.turns.flatMap(({ suggestions }) => suggestions ?? [])) {
      if (item.sectionBatch?.id !== id || item.status !== (undoing ? "applied" : "preview"))
        continue;
      const range = ranges[item.sectionBatch.index];
      if (!range) continue;
      updates.set(
        item,
        undoing
          ? {
              ...item,
              range: this.retrack(item, range, proposedEdit),
              status: "preview",
              appliedText: undefined,
            }
          : this.applied(item, range, draft),
      );
    }
    if (updates.size) this.replace(updates);
  }

  at({ turn, position }: SuggestionPlace): Suggestion | undefined {
    return this.turns[turn]?.suggestions?.[position];
  }

  private isOpen(place: SuggestionPlace) {
    const item = this.at(place);
    return !!item && reviewStatus(item, this.editor.getText()) === "preview";
  }

  update(place: SuggestionPlace, update: Partial<Suggestion>) {
    const item = this.at(place);
    if (item) this.replace(new Map([[item, { ...item, ...update }]]));
  }

  release() {
    for (const range of this.tracked) range.release();
    this.tracked.clear();
  }

  private replace(updates: ReadonlyMap<Suggestion, Suggestion>) {
    this.set({
      turns: this.turns.map((turn) =>
        turn.suggestions?.some((item) => updates.has(item))
          ? { ...turn, suggestions: turn.suggestions.map((item) => updates.get(item) ?? item) }
          : turn,
      ),
    });
  }

  private settle(ranges: readonly TrackedRange[], status: "reverted" | "kept") {
    const items = this.turns.flatMap(({ suggestions }) => suggestions ?? []);
    this.replace(
      new Map(
        items
          .filter(({ range }) => ranges.includes(range))
          .map((item) => [item, { ...item, status }]),
      ),
    );
  }

  private applied(item: Suggestion, range: TextRange, draft: string): Suggestion {
    return {
      ...item,
      range: this.retrack(item, range),
      appliedText: draft.slice(range.from, range.to),
      status: "applied",
    };
  }

  private retrack(item: Suggestion, range: TextRange, options?: TrackOptions) {
    if (this.tracked.delete(item.range)) item.range.release();
    return this.track(this.editor.trackRange(range, options));
  }

  private track(range: TrackedRange) {
    this.tracked.add(range);
    return range;
  }
}
