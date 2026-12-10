import { compareLines, rawLines } from "../tabs/line-diff.ts";

export interface SelectionEdit {
  readonly from: number;
  readonly to: number;
  readonly before: string;
  readonly after: string;
}

/**
 * Models often put the replacement on lines of its own (`<replacement>\ntext\n</replacement>`).
 * Those framing line breaks are not part of the edit when the original text does not start or
 * end with one: kept, they would split the paragraph the selection sits in.
 */
export function fitReplacement(before: string, after: string): string {
  let fitted = after;
  if (!/^(?:\r\n|\r|\n)/.test(before)) fitted = fitted.replace(/^(?:\r\n|\r|\n)+/, "");
  if (!/(?:\r\n|\r|\n)$/.test(before)) fitted = fitted.replace(/(?:\r\n|\r|\n)+$/, "");
  return fitted;
}

/** Use unchanged lines to separate decisions, ignoring the provider's choice of line endings. */
export function selectionEdits(before: string, proposal: string): SelectionEdit[] {
  const after = fitReplacement(before, proposal);
  const original = rawLines(before);
  const proposed = rawLines(after);
  const normalized = (line: string) => line.replace(/\r\n?/g, "\n");
  const crlfOnly = before.includes("\r\n") && !/(?<!\r)\n/.test(before);
  const edits: SelectionEdit[] = [];
  let left = 0;
  let right = 0;
  let from = 0;
  let to = 0;
  let replacement = "";

  function finishEdit() {
    if (from === to && !replacement) return;
    // A shared trailing line break is outside the edit, even in a mixed-ending file.
    const originalBreak = /(?:\r\n|\r|\n)$/.exec(before.slice(from, to))?.[0];
    const newBreak = /(?:\r\n|\r|\n)$/.exec(replacement)?.[0];
    const end = originalBreak && newBreak ? to - originalBreak.length : to;
    const rawAfter =
      originalBreak && newBreak ? replacement.slice(0, -newBreak.length) : replacement;
    edits.push({
      from,
      to: end,
      before: before.slice(from, end),
      after: crlfOnly ? rawAfter.replace(/\r\n|\r|\n/g, "\r\n") : rawAfter,
    });
    replacement = "";
  }

  for (const line of compareLines(original.map(normalized), proposed.map(normalized))) {
    if (line.kind === "removed") to += original[left++]?.length ?? 0;
    else if (line.kind === "added") replacement += proposed[right++] ?? "";
    else {
      finishEdit();
      to += original[left++]?.length ?? 0;
      from = to;
      right++;
    }
  }
  finishEdit();
  return edits;
}
