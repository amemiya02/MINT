import diffSequence from "@jest/diff-sequences";
import { compareLines, rawLines } from "../../tabs/line-diff.ts";
import type { ReviewRange } from "../writing-tasks.ts";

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
