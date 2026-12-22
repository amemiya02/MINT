import type { MintEditor, TextRange } from "@mint/editor";

export interface WritingSelection {
  readonly editor: MintEditor;
  readonly text: string;
  readonly range: ReturnType<MintEditor["trackRange"]>;
}

/** Follow the passage a question is about. */
export function trackPassage(editor: MintEditor, place: TextRange, text: string) {
  const tracked = editor.trackRange(place);
  return {
    ...tracked,
    current() {
      const range = tracked.current();
      const from = range.from - text.length;
      // Undoing its deletion puts the passage back in front of what was left of its place. Only
      // the very same text counts: nothing else was meant to be sent.
      const back =
        !!text &&
        range.from === range.to &&
        from >= 0 &&
        editor.getText().slice(from, range.to) === text;
      return back ? { from, to: range.to } : range;
    },
  };
}

export function captureWritingSelection(
  editor: MintEditor,
  allowCaret = false,
): WritingSelection | null {
  const { anchor, head } = editor.getSelection();
  if (anchor === head && !allowCaret) return null;
  const from = Math.min(anchor, head);
  const to = Math.max(anchor, head);
  const text = editor.getText().slice(from, to);
  return { editor, text, range: trackPassage(editor, { from, to }, text) };
}

export function applyWritingSelection(
  origin: WritingSelection,
  replacement: string,
  canApply: boolean,
) {
  const range = origin.range.current();
  const current = origin.editor.getText().slice(range.from, range.to);
  if (!canApply || !origin.range.hasBoundaries() || current !== origin.text)
    return { status: "conflict", current } as const;
  if (replacement !== origin.text) origin.editor.replaceRange(range, replacement);
  return { status: "applied" } as const;
}
