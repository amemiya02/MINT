// Seam 1: the editor core's public interface.
// Create an editor from text, drive it with commands, assert on text / selection / events.
import { afterEach, describe, expect, it } from "vitest";
import { createEditor, type MintEditor } from "../src/index.ts";

const editors: MintEditor[] = [];
function open(text: string): MintEditor {
  const editor = createEditor({ parent: document.body, text });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("editor core", () => {
  it("returns the document text exactly as it was opened", () => {
    expect(open("# Title\n\nBody\n").getText()).toBe("# Title\n\nBody\n");
  });

  it("inserts typed text at the selection", () => {
    const editor = open("Hello world");
    editor.setSelection({ anchor: 6, head: 11 });
    editor.execute("insertText", "MINT");
    expect(editor.getText()).toBe("Hello MINT");
    expect(editor.getSelection()).toEqual({ anchor: 10, head: 10 });
  });

  it("restores the native selection when focus returns without a selection", async () => {
    const editor = open("selected text");
    editor.focus();
    editor.setSelection({ anchor: 0, head: 8 });
    const content = document.activeElement as HTMLElement;
    content.blur();
    document.getSelection()?.removeAllRanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    content.focus();
    editor.focus();
    expect(document.getSelection()?.toString()).toBe("selected");
  });

  it("keeps a selection made while a dialog had the focus when the dialog gives it back", () => {
    const editor = open("selected text");
    editor.focus();
    const content = document.activeElement as HTMLElement;
    content.blur();
    editor.setSelection({ anchor: 0, head: 8 });
    // A closing dialog focuses the content itself, where the browser still has the old cursor.
    content.focus();
    document.dispatchEvent(new Event("selectionchange"));
    expect(editor.getSelection()).toEqual({ anchor: 0, head: 8 });
    expect(document.getSelection()?.toString()).toBe("selected");
  });

  it("notifies subscribers when the text changes", () => {
    const editor = open("a");
    const events: string[] = [];
    editor.subscribe((event) => events.push(event.type));
    editor.setSelection({ anchor: 1 });
    editor.execute("insertText", "b");
    expect(events).toContain("change");
  });

  it("stops notifying after unsubscribe", () => {
    const editor = open("a");
    let calls = 0;
    const unsubscribe = editor.subscribe(() => calls++);
    unsubscribe();
    editor.execute("insertText", "b");
    expect(calls).toBe(0);
  });

  it("undoes and redoes edits", () => {
    const editor = open("one");
    editor.setSelection({ anchor: 3 });
    editor.execute("insertText", " two");
    expect(editor.execute("undo")).toBe(true);
    expect(editor.getText()).toBe("one");
    expect(editor.execute("redo")).toBe(true);
    expect(editor.getText()).toBe("one two");
  });

  it("keeps CRLF line endings and uses them for new line breaks", () => {
    const editor = open("a\r\nb\r\n");
    editor.setSelection({ anchor: 4 }); // after "b"
    editor.execute("insertText", "\nc");
    expect(editor.getText()).toBe("a\r\nb\r\nc\r\n");
  });

  it("keeps a UTF-8 byte order mark outside the editable text", () => {
    const editor = open("﻿# Title\n");
    editor.setSelection({ anchor: 0 });
    editor.execute("insertText", "x");
    expect(editor.getText()).toBe("﻿x# Title\n");
  });

  it("reports selection offsets in the coordinates of getText()", () => {
    const editor = open("﻿ab\r\ncd");
    editor.setSelection({ anchor: 6 }); // between "c" and "d"
    editor.execute("insertText", "X");
    expect(editor.getText()).toBe("﻿ab\r\ncXd");
    expect(editor.getSelection()).toEqual({ anchor: 7, head: 7 });
  });

  it("tracks replacement typing and keeps insertions at intact edges outside the range", () => {
    const editor = open("one two three");
    const origin = editor.trackRange({ from: 0, to: editor.getText().length });
    editor.setSelection({ anchor: 7 });
    editor.execute("insertText", "!");
    editor.setSelection({ anchor: 4 });
    editor.execute("insertText", "[");

    const tracked = origin.trackSubrange({ from: 4, to: 7 }, { followReplacedEdges: true });
    const { from, to } = tracked.current();
    expect(tracked.hasBoundaries()).toBe(true);
    expect(editor.getText().slice(from, to)).toBe("two");

    editor.setSelection({ anchor: from, head: to });
    for (const character of "TWO") editor.execute("insertText", character);
    const replacement = tracked.current();
    expect(tracked.hasBoundaries()).toBe(true);
    expect(editor.getText().slice(replacement.from, replacement.to)).toBe("TWO");
  });

  it("preserves mixed line endings that the user did not touch", () => {
    const editor = open("a\nb\r\nc\rd");
    editor.setSelection({ anchor: 0 });
    editor.execute("insertText", "> ");
    expect(editor.getText()).toBe("> a\nb\r\nc\rd");
  });
});

describe("replacing the text (reload from disk)", () => {
  it("takes the new text and keeps the cursor next to the text around it", () => {
    const editor = open("one\ntwo\nthree\n");
    editor.setSelection({ anchor: 10 }); // "th|ree"
    editor.replaceText("zero\none\ntwo\nthree\n");
    expect(editor.getText()).toBe("zero\none\ntwo\nthree\n");
    expect(editor.getSelection()).toEqual({ anchor: 15, head: 15 });
  });
});
