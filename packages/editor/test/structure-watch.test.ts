// The outline and word count are kept per block across incremental parses. These
// properties hold them to what reading the whole document from scratch gives.
import { MarkdownParser } from "@lezer/markdown";
import { defaultDialect } from "@mint/markdown";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEditor,
  type EditorMode,
  type MintEditor,
  type OutlineView,
  type WordCount,
} from "../src/index.ts";
import { finishParsing } from "./parsed.ts";

const mounted: { editor: MintEditor; parent: HTMLElement }[] = [];
const dialect = {
  ...defaultDialect,
  extended: { toc: true, highlight: true, superscript: true, subscript: true },
};
function open(text: string, mode: EditorMode = "livePreview") {
  const parent = document.createElement("div");
  document.body.append(parent);
  const editor = createEditor({ parent, text, dialect, mode });
  mounted.push({ editor, parent });
  return { editor, parent };
}
function closeAll() {
  for (const { editor, parent } of mounted.splice(0)) {
    editor.destroy();
    parent.remove();
  }
}
afterEach(() => {
  closeAll();
  vi.useRealTimers();
});

const block = fc.constantFrom(
  "# Title *one*",
  "## 标题 two ##",
  "Setext `code`\n---",
  "Plain words, don't re-read 3.14",
  '中文段落 mixed with [a link](https://example.com "t") and <https://x.org>',
  "- item one\n- item two\n  - ### nested heading\n  - [ ] task",
  "1. first\n\n   second paragraph\n2. next",
  "> quoted\n> # in a quote\n> - list\nlazy line",
  "| a | b |\n| --- | :-: |\n| **1** | x\\|y |",
  "```js\nconst a = 1; // # no heading\n```",
  "```markdown\n# not **counted** as markers\n```",
  "$$\nx^2 + y\n$$",
  "[ref]: https://example.com 'title'",
  "text[^1]\n\n[^1]: note words",
  "<div>\n<b>html</b>\n</div>",
  "***",
  "    indented code",
  "[TOC]",
  "==marked== H~2~O x^2^",
);
const manuscript = fc.array(block, { maxLength: 12 }).map((blocks) => blocks.join("\n\n"));
const inserted = fc.constantFrom(
  "x",
  " ",
  "\n",
  "\n\n",
  "#",
  "## ",
  "```\n",
  "> ",
  "- ",
  "字",
  "---\n",
  "`",
);
const edits = fc.array(fc.tuple(fc.nat(), fc.nat(6), inserted), { minLength: 1, maxLength: 6 });

/** Counts that do not depend on how the document was parsed: everything read at once. */
function fresh(text: string) {
  const { editor } = open(text, "source");
  return { count: editor.getWordCount(), outline: editor.getOutline() };
}

const shown = (headings: OutlineView["headings"] = []) =>
  headings.map(({ level, text }) => ({ level, text }));

describe("outline and word count across edits", () => {
  it("agree with a document opened fresh", () => {
    fc.assert(
      fc.property(manuscript, edits, (text, changes) => {
        closeAll();
        // Source mode: the structure does not depend on the preview, which is slow to draw here.
        const { editor } = open(text, "source");
        let watched = undefined as OutlineView | undefined;
        editor.watchOutline((outline) => {
          watched = outline;
        });
        editor.getWordCount();
        for (const [at, remove, insert] of changes) {
          const from = at % (editor.getText().length + 1);
          editor.replaceRange(
            { from, to: Math.min(editor.getText().length, from + remove) },
            insert,
          );
        }
        const { count, outline } = fresh(editor.getText());
        expect(editor.getWordCount()).toEqual(count);
        expect(editor.getOutline()).toEqual(outline);
        expect(shown(watched?.headings)).toEqual(shown(outline));
      }),
      { numRuns: 60 },
    );
  });
});

describe("a document too long to read in one step", () => {
  const chapters = Array.from(
    { length: 600 },
    (_, i) =>
      `## Chapter ${i + 1}\n\n${"Some *plain* prose, `code` and [links](x.md). ".repeat(20)}`,
  );

  it("is read to its end even if typing never leaves time for more than one step", () => {
    // Real time still limits each step; only the waiting between steps is skipped.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { editor } = open(`start\n\n${chapters.join("\n\n")}\n\n## The end`, "source");
    const last = vi.fn<(heading: string | undefined) => void>();
    editor.watchOutline(({ headings }) => last(headings.at(-1)?.text));
    let steps = 0;
    while (last.mock.lastCall?.[0] !== "The end" && steps < 400) {
      steps++;
      vi.advanceTimersToNextTimer();
      editor.replaceRange({ from: 5, to: 5 }, "x");
    }
    expect(last).toHaveBeenLastCalledWith("The end");
    // Otherwise the document was too short to say anything about interruptions.
    expect(steps).toBeGreaterThan(1);

    vi.runAllTimers();
    const { count, outline } = fresh(editor.getText());
    expect(editor.getOutline()).toEqual(outline);
    expect(editor.getWordCount()).toEqual(count);
  });
});

it("a document nobody watches keeps no parse of itself", () => {
  vi.useFakeTimers();
  const { editor } = open("# One");
  const parses = vi.spyOn(MarkdownParser.prototype, "createParse");
  const parsesToCount = () => {
    parses.mockClear();
    editor.getWordCount();
    return parses.mock.calls.length;
  };
  const leave = editor.watchOutline(() => {});
  vi.runAllTimers();
  // While someone watches, the document has been read already.
  expect(parsesToCount()).toBe(0);
  leave();
  expect(parsesToCount()).toBe(1);
  parses.mockRestore();
});

it("changing the dialect reads the document again", () => {
  vi.useFakeTimers();
  const { editor } = open("# One ==two==\n\nx^2^");
  const outlines: OutlineView[] = [];
  const counts: WordCount[] = [];
  editor.watchOutline((outline) => outlines.push(outline));
  editor.watchWordCount((count) => counts.push(count));
  vi.runAllTimers();
  expect(shown(outlines.at(-1)?.headings)).toEqual([{ level: 1, text: "One two" }]);
  expect(counts.at(-1)?.characters).toBe(8);

  editor.setDialect(defaultDialect);
  vi.runAllTimers();
  expect(shown(outlines.at(-1)?.headings)).toEqual([{ level: 1, text: "One ==two==" }]);
  expect(counts.at(-1)?.characters).toBe(14);
});

describe("watching the word count", () => {
  it("reports at once, then after typing pauses, and only when the count changes", () => {
    vi.useFakeTimers();
    const { editor } = open("one two");
    const seen: WordCount[] = [];
    const stop = editor.watchWordCount((count) => seen.push(count));
    vi.runAllTimers();
    expect(seen.map(({ words }) => words)).toEqual([2]);

    editor.setSelection({ anchor: 7 });
    editor.execute("insertText", " three");
    editor.execute("insertText", " four");
    expect(seen).toHaveLength(1);
    vi.runAllTimers();
    expect(seen.map(({ words }) => words)).toEqual([2, 4]);

    editor.execute("insertText", " ");
    vi.runAllTimers();
    expect(seen).toHaveLength(2);

    const late: WordCount[] = [];
    editor.watchWordCount((count) => late.push(count));
    vi.runAllTimers();
    expect(late.map(({ words }) => words)).toEqual([4]);

    // One that arrives between an edit and the count is told even if the count stays the same.
    const between: WordCount[] = [];
    editor.execute("insertText", " ");
    editor.watchWordCount((count) => between.push(count));
    expect(between).toEqual([]);
    vi.runAllTimers();
    expect(between.map(({ words }) => words)).toEqual([4]);
    seen.length = 2;

    stop();
    editor.execute("insertText", "five");
    vi.runAllTimers();
    expect(seen).toHaveLength(2);
  });

  it("is known at once when a document comes back into view, and right after edits meanwhile", () => {
    vi.useFakeTimers();
    const { editor } = open("one two three");
    const look = () => {
      const counts: number[] = [];
      const stop = editor.watchWordCount(({ words }) => counts.push(words));
      return { counts, stop };
    };
    const first = look();
    vi.runAllTimers();
    expect(first.counts).toEqual([3]);
    first.stop();

    const second = look();
    expect(second.counts).toEqual([3]);
    second.stop();
    expect(vi.getTimerCount()).toBe(0);

    editor.replaceText("one two three four");
    const third = look();
    vi.runAllTimers();
    expect(third.counts).toEqual([4]);
    editor.replaceText("five");
    vi.runAllTimers();
    expect(third.counts).toEqual([4, 1]);
    third.stop();
  });

  it("stops when the editor is closed", () => {
    vi.useFakeTimers();
    const { editor } = open("one");
    const watcher = vi.fn();
    editor.watchWordCount(watcher);
    closeAll();
    vi.runAllTimers();
    expect(watcher).not.toHaveBeenCalled();
  });
});

it("a table of contents link goes to its heading after edits have moved it", async () => {
  const { editor, parent } = open("[TOC]\n\nintro\n\n# One\n\n# Two\n\nend");
  finishParsing(parent);
  editor.setSelection({ anchor: 12 });
  const links = () => [...parent.querySelectorAll(".cm-mint-toc-entry")];
  const [, two] = links();
  expect(links().map((link) => link.textContent)).toEqual(["One", "Two"]);

  editor.execute("insertText", " with more words");
  // Nothing in the table changed, so it was not redrawn.
  expect(links()[1]).toBe(two);
  two?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(editor.getText().slice(editor.getSelection().head)).toBe("# Two\n\nend");

  editor.execute("insertText", "x");
  expect(links().map((link) => link.textContent)).toEqual(["One"]);
});
