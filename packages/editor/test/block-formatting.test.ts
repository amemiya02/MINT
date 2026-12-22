// Seam 1: the editor core's public interface.
// Lists, quotes, inline code and strikethrough: every toggle changes only markers,
// leaves the rest of the document alone, and can be taken back.
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { defaultDialect, renderHtml } from "@mint/markdown";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { createEditor, type MintEditor } from "../src/index.ts";

const editors: MintEditor[] = [];
/** Open `text`; a `|` marks the cursor, two `|` mark a selection. */
function open(marked: string): MintEditor {
  const [a, b] = [marked.indexOf("|"), marked.lastIndexOf("|")];
  const editor = createEditor({ parent: document.body, text: marked.replaceAll("|", "") });
  editors.push(editor);
  if (a >= 0) editor.setSelection({ anchor: a, head: a === b ? a : b - 1 });
  return editor;
}
function marked(editor: MintEditor): string {
  const text = editor.getText();
  const { anchor, head } = editor.getSelection();
  const [from, to] = [Math.min(anchor, head), Math.max(anchor, head)];
  if (from === to) return `${text.slice(0, from)}|${text.slice(from)}`;
  return `${text.slice(0, from)}|${text.slice(from, to)}|${text.slice(to)}`;
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

type Kind = "bullet" | "ordered" | "task";
const list = (before: string, kind: Kind) => {
  const editor = open(before);
  editor.execute("toggleList", kind);
  return editor.getText();
};

describe("toggleList", () => {
  it("starts a list on an empty line, with the cursor after the marker", () => {
    const editor = open("a\n\n|\n");
    editor.execute("toggleList", "bullet");
    expect(marked(editor)).toBe("a\n\n- |\n");
  });

  it.each<[Kind, string]>([
    ["bullet", "- one\n- two\n\n- three\n"],
    ["ordered", "1. one\n2. two\n\n3. three\n"],
    ["task", "- [ ] one\n- [ ] two\n\n- [ ] three\n"],
  ])("makes the selected lines items of a %s list and takes that back", (kind, items) => {
    const editor = open("|one\ntwo\n\nthree|\n");
    editor.execute("toggleList", kind);
    expect(editor.getText()).toBe(items);
    editor.execute("toggleList", kind);
    expect(editor.getText()).toBe("one\ntwo\n\nthree\n");
  });

  it("gives a paragraph of several lines one marker", () => {
    expect(list("one\ntw|o\n", "bullet")).toBe("- one\ntwo\n");
  });

  it("changes the kind of an item and keeps its content and its marker where it can", () => {
    expect(list("|* one\n* two|\n", "task")).toBe("* [ ] one\n* [ ] two\n");
    expect(list("|* [x] one\n* [ ] two|\n", "bullet")).toBe("* one\n* two\n");
    expect(list("|1. one\n2. two|\n", "bullet")).toBe("- one\n- two\n");
    expect(list("|3) one\n4) two|\n", "task")).toBe("3) [ ] one\n4) [ ] two\n");
  });

  it("goes on counting from the item above", () => {
    expect(list("4. one\n\ntw|o\n", "ordered")).toBe("4. one\n\n5. two\n");
    expect(list("- one\n\ntw|o\n", "ordered")).toBe("- one\n\n1. two\n");
  });

  it("keeps what is nested in an item inside it when the marker gets wider or narrower", () => {
    expect(list("- on|e\n  - nested\n\n  more\n- two\n", "ordered")).toBe(
      "1. one\n   - nested\n\n   more\n- two\n",
    );
    expect(list("|1. one\n   - nested\n   - other\n2. two|\n", "bullet")).toBe(
      "- one\n  - nested\n  - other\n- two\n",
    );
  });

  it("counts a tab as the columns it takes up", () => {
    expect(list("|- a|\n\t- b\n\n\tmore\n\n\t```\n\tcode\n\t```\n", "bullet")).toBe(
      "a\n- b\n\nmore\n\n```\ncode\n```\n",
    );
    // A tab already reaches as far as the wider marker needs.
    expect(list("|- a|\n\t- b\n", "ordered")).toBe("1. a\n\t- b\n");
    expect(list("99. z\n- |a\n\t- b\n", "ordered")).toContain("\n100. a\n       - b\n");
  });

  it("keeps the number a list starts with", () => {
    expect(list("|5. one\n- two\n- three|\n", "ordered")).toBe("5. one\n6. two\n7. three\n");
  });

  it("numbers a nested list apart from the list around it", () => {
    expect(list("|- a\n  - b\n  - c\n- d|\n", "ordered")).toBe("1. a\n   1. b\n   2. c\n2. d\n");
  });

  it("does not include the line a selection only just reaches", () => {
    expect(list("|one\n|two\n", "bullet")).toBe("- one\ntwo\n");
  });

  it("leaves rules and link definitions in a selection alone", () => {
    expect(list("|one\n\n---\n\n[a]: https://b.c\n\ntwo|\n", "bullet")).toBe(
      "- one\n\n---\n\n[a]: https://b.c\n\n- two\n",
    );
  });

  it("does not let a line without its marker fall into the item above or below", () => {
    expect(list("1. one\n2. tw|o\n3. three\n", "ordered")).toBe("1. one\n\ntwo\n\n3. three\n");
  });

  it("leaves what is below a nested item readable when its marker goes", () => {
    expect(list("- a\n\t- |b\n\t\t- c\n", "bullet")).toBe("- a\n\n\tb\n    - c\n");
    expect(list("- a\n    - |b\n        - c\n", "bullet")).toBe("- a\n\n    b\n    - c\n");
    expect(list("- a\n  - |b\n    - c\n", "bullet")).toBe("- a\n\n  b\n  - c\n");
  });

  it("puts what was in an item in line with the items after it when its marker goes", () => {
    expect(list("  - |a\n    - c\n  - d\n", "bullet")).toBe("  a\n  - c\n  - d\n");
    expect(list("- a\n    - |b\n      - c\n    - d\n", "bullet")).toBe(
      "- a\n\n    b\n    - c\n    - d\n",
    );
    expect(list("- a\n    1. |b\n       - c\n    2. d\n", "ordered")).toBe(
      "- a\n\n    b\n    - c\n    2. d\n",
    );
  });

  it("keeps the rest of a numbered list apart from the lines of an item without its marker", () => {
    expect(list("1. o|ne\n   more\n2. two\n3. three\n", "ordered")).toBe(
      "one\nmore\n\n2. two\n3. three\n",
    );
  });

  it("changes no space inside indented code", () => {
    expect(list("- a\n    - |b\n\n          code\n\n    - c\n", "bullet")).toBe(
      "- a\n\n    b\n\n      code\n\n    - c\n",
    );
    expect(list("> - |b\n>\n>       code\n", "bullet")).toBe("> b\n>\n>     code\n");
  });

  it("reads indentation by its width, whether spaces or tabs make it up", () => {
    expect(list("- a\n    - |b\n\t\t- c\n", "bullet")).toBe("- a\n\n    b\n    - c\n");
    expect(list("- a\n\t- |b\n        - c\n", "bullet")).toBe("- a\n\n\tb\n    - c\n");
  });

  it("moves a paragraph that tabs put in a nested item along with that item", () => {
    expect(list("- |a\n\t- b\n\n\t\tmore\n", "bullet")).toBe("a\n- b\n\n    more\n");
  });

  it("takes a quote out of its item whole", () => {
    expect(list("- a\n    - > |b\n      > c\n", "bullet")).toBe("- a\n\n    > b\n    > c\n");
    expect(list("- a\n- > |b\n", "bullet")).toBe("- a\n\n> b\n");
  });

  it("works inside a quote", () => {
    expect(list("> |one\n> two|\n", "bullet")).toBe("> - one\n> - two\n");
    expect(list("> - one\n> - tw|o\n> - three\n", "bullet")).toBe("> - one\n>\n> two\n> - three\n");
    expect(list("> 1. one\n> 2. tw|o\n> 3. three\n", "ordered")).toBe(
      "> 1. one\n>\n> two\n>\n> 3. three\n",
    );
  });

  it("leaves code, tables, front matter and underlined headings alone", () => {
    for (const block of [
      "```\nco|de\n```\n",
      "| a |\n| - |\n| b |\n",
      "---\nti|tle: x\n---\n",
      "Tit|le\n===\n",
    ]) {
      const editor = open(block.startsWith("| a") ? block.replaceAll("|", "¦") : block);
      if (block.startsWith("| a")) {
        editor.replaceText(block);
        editor.setSelection({ anchor: 2, head: 2 });
      }
      const before = editor.getText();
      expect(editor.execute("toggleList", "bullet")).toBe(false);
      expect(editor.getText()).toBe(before);
    }
  });
});

describe("toggleQuote", () => {
  it("quotes the whole paragraph and unquotes it again", () => {
    const editor = open("one\ntw|o\n\nthree\n");
    editor.execute("toggleQuote");
    expect(marked(editor)).toBe("> one\n> tw|o\n\nthree\n");
    editor.execute("toggleQuote");
    expect(marked(editor)).toBe("one\ntw|o\n\nthree\n");
  });

  it("quotes selected paragraphs as one quote", () => {
    const editor = open("|one\n\ntwo|\n");
    editor.execute("toggleQuote");
    expect(editor.getText()).toBe("> one\n>\n> two\n");
  });

  it("quotes a code block whole", () => {
    const editor = open("```js\nlet a|;\n```\n");
    editor.execute("toggleQuote");
    expect(editor.getText()).toBe("> ```js\n> let a;\n> ```\n");
  });

  it("leaves front matter in a selection alone", () => {
    const editor = open("|---\ntitle: x\n---\n\none|\n");
    editor.execute("toggleQuote");
    expect(editor.getText()).toBe("---\ntitle: x\n---\n>\n> one\n");
  });

  it("does not turn the text after a marker and a tab into code", () => {
    const editor = open(">\ton|e\n");
    editor.execute("toggleQuote");
    expect(editor.getText()).toBe("  one\n");
  });

  it("unquotes a paragraph whose marker is left out on later lines", () => {
    const editor = open("> one\ntw|o\n");
    editor.execute("toggleQuote");
    expect(editor.getText()).toBe("one\ntwo\n");
  });
});

describe("toggleInlineCode and toggleStrikethrough", () => {
  it("wraps the selection and unwraps it", () => {
    const editor = open("a |word| b\n");
    editor.execute("toggleInlineCode");
    expect(marked(editor)).toBe("a `|word|` b\n");
    editor.execute("toggleInlineCode");
    expect(marked(editor)).toBe("a |word| b\n");
    editor.execute("toggleStrikethrough");
    expect(marked(editor)).toBe("a ~~|word|~~ b\n");
    editor.execute("toggleStrikethrough");
    expect(marked(editor)).toBe("a |word| b\n");
  });

  it("fences code that contains backticks so that it reads back the same", () => {
    const editor = open("a |`x`| b\n");
    editor.execute("toggleInlineCode");
    // The selected text was code itself, so it becomes plain text first.
    expect(editor.getText()).toBe("a x b\n");
    const inner = open("a |x`y`| b\n");
    inner.execute("toggleInlineCode");
    expect(inner.getText()).toBe("a `` x`y` `` b\n");
    inner.execute("toggleInlineCode");
    expect(inner.getText()).toBe("a x`y` b\n");
  });
});

describe("several cursors", () => {
  it("toggles inline code at each of them, however it is fenced", () => {
    const editor = open("one\n``a`b``\ntwo `c`\n");
    const view = EditorView.findFromDOM(document.body.lastElementChild as HTMLElement);
    if (!view) throw new Error("no editor");
    view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.range(0, 3),
        EditorSelection.range(6, 9),
        EditorSelection.cursor(18),
      ]),
    });
    editor.execute("toggleInlineCode");
    expect(editor.getText()).toBe("`one`\na`b\ntwo c\n");
  });
});

describe("a list with something in its items", () => {
  // Read back by the exporter, which knows nothing of the command under test.
  const shape = (text: string) => {
    const html = document.createElement("div");
    html.innerHTML = renderHtml(text, defaultDialect);
    return {
      items: html.querySelectorAll("li").length,
      code: [...html.querySelectorAll("pre")].map((pre) => pre.textContent),
    };
  };
  const column = (text: string) =>
    [...text].reduce((end, char) => end + (char === "\t" ? 4 - (end % 4) : 1), 0);
  const child = fc.constantFrom<readonly string[]>(
    ["- nested"],
    ["1. nested"],
    ["", "more", ""],
    ["", "```", "let a;", "```", ""],
    ["- nested", "", "\tdeeper", ""],
  );

  it("keeps it there when the marker changes, and changes nothing else when it goes", () => {
    fc.assert(
      fc.property(
        fc.array(child, { minLength: 1, maxLength: 4 }),
        fc.constantFrom("\t", "    ", "exact"),
        fc.constantFrom("- ", "* ", "1. ", "10. "),
        fc.constantFrom("", "> "),
        fc.constantFrom("", "  ", "\t", "    "),
        fc.constantFrom<Kind>("bullet", "ordered", "task"),
        (children, indent, marker, quote, outer, kind) => {
          const by = indent === "exact" ? " ".repeat(marker.length) : indent;
          const lines = [`${outer}${marker}first`];
          for (const line of children.flat()) lines.push(line && outer + by + line);
          if (outer) lines.unshift("- outer", "");
          const text = lines.map((line) => `${quote}${line}\n`).join("");
          const before = shape(text);
          // A tab does not always reach under a wide marker: then nothing is in the item.
          fc.pre(column(quote + outer + by) >= column(quote + outer + marker));
          fc.pre(before.items === lines.filter((line) => /^\s*(?:[-*]|\d+\.) /.test(line)).length);
          const editor = open(text);
          editor.setSelection({ anchor: text.indexOf("first") });
          editor.execute("toggleList", kind);
          const was = /\d/.test(marker) ? "ordered" : "bullet";
          const after = shape(editor.getText());
          expect(after).toEqual({ ...before, items: before.items - (kind === was ? 1 : 0) });
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("lists in lists", () => {
  type Part = "more" | "code" | "quote" | readonly Item[];
  interface Item {
    readonly marker: string;
    readonly quoted: boolean;
    readonly indent: "exact" | "\t" | "    ";
    readonly parts: readonly Part[];
  }
  const { items } = fc.letrec<{ items: readonly Item[]; parts: readonly Part[] }>((tie) => ({
    items: fc.array(
      fc.record({
        marker: fc.constantFrom("- ", "* ", "1. ", "- [ ] "),
        quoted: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
        indent: fc.constantFrom("exact", "\t", "    "),
        parts: tie("parts"),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    parts: fc.oneof(
      { maxDepth: 3 },
      fc.constant([]),
      fc.array(fc.oneof(fc.constantFrom("more", "code", "quote"), tie("items")), { maxLength: 2 }),
    ) as fc.Arbitrary<readonly Part[]>,
  }));

  /** The text, with every word (`w0`, `w1`…) once, and how deep in lists each of them is. */
  function write(list: readonly Item[], quote: string) {
    const lines: string[] = [];
    const depths: [word: string, depth: number][] = [];
    const targets: { word: string; item: Item; inside: string[] }[] = [];
    const word = (depth: number) => {
      const next = `w${depths.length}`;
      depths.push([next, depth]);
      return next;
    };
    const add = (list: readonly Item[], indent: string, depth: number) => {
      const [{ marker } = { marker: "" }] = list;
      list.forEach((item, i) => {
        const own = /\d/.test(marker) ? `${i + 1}. ` : marker;
        const quoted = item.quoted && !own.includes("[");
        const first = depths.length;
        const target = { word: word(depth), item: { ...item, marker: own, quoted } };
        lines.push(`${indent}${own}${quoted ? "> " : ""}${target.word}`);
        const inner =
          indent + (item.indent === "exact" ? " ".repeat(own.trimEnd().length + 1) : item.indent);
        for (const part of item.parts) {
          if (typeof part !== "string") add(part, inner, depth + 1);
          // The editor and the exporter disagree on what such a tab belongs to.
          else if (inner.includes("\t")) continue;
          else if (part === "more") lines.push("", inner + word(depth), "");
          else if (part === "quote") lines.push("", `${inner}> ${word(depth)}`, "");
          else lines.push("", `${inner}\`\`\``, `${inner}  let a;`, `${inner}\`\`\``, "");
        }
        targets.push({ ...target, inside: depths.slice(first).map(([word]) => word) });
      });
    };
    add(list, "", 1);
    const text = lines.map((line) => `${(quote + line).trimEnd()}\n`).join("");
    return { text, depths, targets };
  }

  /** Read back by the exporter, which knows nothing of the command under test. */
  function read(text: string) {
    const html = document.createElement("div");
    html.innerHTML = renderHtml(text, defaultDialect);
    const code = [...html.querySelectorAll("pre")].map((pre) => {
      pre.remove();
      return pre.textContent;
    });
    const depths: [string, number][] = [];
    const walker = document.createTreeWalker(html, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      let depth = 0;
      for (let at = walker.currentNode.parentElement; at; at = at.parentElement)
        if (at.localName === "li") depth++;
      for (const [word] of walker.currentNode.nodeValue?.matchAll(/w\d+/g) ?? [])
        depths.push([word, depth]);
    }
    return { depths, code, quotes: html.querySelectorAll("blockquote").length };
  }

  it("only what is in the item moves out with it, and nothing else changes place", () => {
    fc.assert(
      fc.property(
        items,
        fc.constantFrom("", "> "),
        fc.nat(),
        fc.constantFrom<Kind>("bullet", "ordered", "task"),
        (list, quote, at, kind) => {
          const { text, depths, targets } = write(list, quote);
          const before = read(text);
          // Some indentation reaches too far, or not far enough, to mean what was intended.
          fc.pre(JSON.stringify(before.depths) === JSON.stringify(depths));
          const { word, item, inside } = targets[at % targets.length] as (typeof targets)[number];
          // A task whose text is a quote is not a task.
          fc.pre(kind !== "task" || !item.quoted);
          const editor = open(text);
          editor.setSelection({ anchor: new RegExp(`${word}\\b`).exec(text)?.index ?? 0 });
          editor.execute("toggleList", kind);
          const { marker } = item;
          const was = marker.includes("[") ? "task" : /\d/.test(marker) ? "ordered" : "bullet";
          const out = new Set(kind === was ? inside : []);
          expect(read(editor.getText())).toEqual({
            ...before,
            depths: depths.map(([word, depth]) => [word, out.has(word) ? depth - 1 : depth]),
          });
        },
      ),
      { numRuns: 400 },
    );
  });
});

describe("any document", () => {
  const line = fc.constantFrom(
    "",
    "text",
    "- item",
    "  - nested",
    "1. first",
    "   more",
    "- [x] done",
    "> quote",
    "# Title",
    "```",
    "a | b",
    "---",
    "    code",
  );
  const words = (text: string) =>
    text.replace(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(?:\[[ xX]\]\s*)?/gm, "").replace(/\s+/g, " ");

  it("a list or quote toggle changes markers, never the words, and undoes in one step", () => {
    fc.assert(
      fc.property(
        fc.array(line, { minLength: 1, maxLength: 10 }),
        fc.nat(),
        fc.nat(),
        fc.constantFrom("bullet", "ordered", "task", "quote"),
        (lines, a, b, kind) => {
          const text = `${lines.join("\n")}\n`;
          const editor = createEditor({
            parent: document.body,
            text,
            settings: {},
            mode: "source",
          });
          try {
            editor.setSelection({ anchor: a % (text.length + 1), head: b % (text.length + 1) });
            const done =
              kind === "quote"
                ? editor.execute("toggleQuote")
                : editor.execute("toggleList", kind as Kind);
            expect(words(editor.getText())).toBe(words(text));
            if (done) editor.execute("undo");
            expect(editor.getText()).toBe(text);
          } finally {
            editor.destroy();
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
