import { ChangeSet, type ChangeSpec, type Transaction } from "@codemirror/state";
import type { MintEditor } from "./editor.ts";
import {
  fileText,
  fileTextLength,
  fromFileOffset,
  sharedFileEffects,
  sliceFileOffsets,
  sliceFileText,
  toFileOffset,
} from "./file-text.ts";
import { minimalDiff } from "./live-preview/helpers.ts";

/** File offsets and exact text on both sides of one undecided edit. */
export interface Revision {
  readonly from: number;
  readonly to: number;
  readonly line: number;
  readonly column: number;
  readonly before: string;
  readonly after: string;
}

/** Track the inverse of the author's actual edits, including edits from a sibling view. */
export class ManualReview {
  private revisions: readonly Revision[] | null = null;
  private rejecting: Revision | null = null;
  private listeners = new Set<() => void>();
  getSnapshot = () => this.revisions;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private publish(revisions: readonly Revision[] | null) {
    this.revisions = revisions;
    for (const listener of this.listeners) listener();
  }

  start() {
    this.publish([]);
  }
  stop() {
    this.publish(null);
  }

  accept(change: Revision) {
    if (this.revisions?.includes(change))
      this.publish(this.revisions.filter((item) => item !== change));
  }

  reject(change: Revision, editor: MintEditor) {
    if (!this.revisions?.includes(change)) return;
    const draft = editor.getText();
    // Keep the reviewed occurrence when a file replacement has several equivalent text diffs.
    this.rejecting = change;
    try {
      editor.replaceText(draft.slice(0, change.from) + change.before + draft.slice(change.to));
    } finally {
      this.rejecting = null;
    }
  }

  record(tr: Transaction) {
    if (!this.revisions) return;
    const hasFileEffects = sharedFileEffects(tr).length > 0;
    if (!tr.docChanged && !hasFileEffects) return;

    const inverse: ChangeSpec[] = [];
    let beforeLen: number;
    let afterLen: number;
    let afterFull: string | undefined;

    if (this.rejecting) {
      beforeLen = fileTextLength(tr.startState);
      afterLen = fileTextLength(tr.state);
      const { from, before: restored, after: replaced } = this.rejecting;
      inverse.push({ from, to: from + restored.length, insert: replaced });
    } else if (!hasFileEffects) {
      // Fast O(changed) path: avoid serializing the entire document twice on every keystroke.
      beforeLen = fileTextLength(tr.startState);
      afterLen = fileTextLength(tr.state);
      let anyChange = false;
      tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        const oldStart = toFileOffset(tr.startState, fromA);
        const oldEnd = toFileOffset(tr.startState, toA);
        const newStart = toFileOffset(tr.state, fromB);
        const newEnd = toFileOffset(tr.state, toB);
        const oldSlice = sliceFileText(tr.startState, fromA, toA);
        const newSlice = sliceFileText(tr.state, fromB, toB);
        if (oldStart === newStart && oldEnd === newEnd && oldSlice === newSlice) return;
        anyChange = true;
        inverse.push({ from: newStart, to: newEnd, insert: oldSlice });
      });
      if (!anyChange) return;
    } else {
      const before = fileText(tr.startState);
      const after = fileText(tr.state);
      if (before === after) return;
      beforeLen = before.length;
      afterLen = after.length;
      afterFull = after;
      let oldEnd = 0;
      let newEnd = 0;
      let changedGap = false;
      tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        const oldStart = toFileOffset(tr.startState, fromA);
        const newStart = toFileOffset(tr.state, fromB);
        changedGap ||= before.slice(oldEnd, oldStart) !== after.slice(newEnd, newStart);
        oldEnd = toFileOffset(tr.startState, toA);
        newEnd = toFileOffset(tr.startState, toB);
        inverse.push({
          from: newStart,
          to: newEnd,
          insert: before.slice(oldStart, oldEnd),
        });
      });
      // Reload and history can also change the BOM or terminators outside the edited ranges.
      if (changedGap || before.slice(oldEnd) !== after.slice(newEnd)) {
        const { start, endBefore, endAfter } = minimalDiff(before, after);
        inverse.splice(0, inverse.length, {
          from: start,
          to: endAfter,
          insert: before.slice(start, endBefore),
        });
      }
    }

    // Use LF explicitly so literal CR and CRLF occupy their original number of file offsets.
    const previous = ChangeSet.of(
      this.revisions.map((item) => ({
        from: item.from,
        to: item.to,
        insert: item.before,
      })),
      beforeLen,
      "\n",
    );
    const combined = ChangeSet.of(inverse, afterLen, "\n").compose(previous);
    const next: Revision[] = [];
    combined.iterChanges((from, to, _fromB, _toB, inserted) => {
      const original = inserted.toString();
      const replacement = afterFull
        ? afterFull.slice(from, to)
        : sliceFileOffsets(tr.state, from, to);
      if (original === replacement) return;
      const pos = fromFileOffset(tr.state, from);
      const line = tr.newDoc.lineAt(pos);
      next.push({
        from,
        to,
        line: line.number,
        column: pos - line.from + 1,
        before: original,
        after: replacement,
      });
    });
    this.publish(next);
  }
}
