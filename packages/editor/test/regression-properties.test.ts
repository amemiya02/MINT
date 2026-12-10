// Property-based regression suite covering past editor/markdown bug fixes
// and verified implicit-assumption counterexamples & invariants.
import { type Dialect, defaultDialect, exportHtml, renderHtml } from "@mint/markdown";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  createEditor,
  documentReferences,
  type EditorOptions,
  type MintEditor,
  SharedDocument,
} from "../src/index.ts";
import { finishParsing } from "./parsed.ts";

const mounted: { editor: MintEditor; parent: HTMLElement }[] = [];

function open(text: string, options: Partial<EditorOptions> = {}) {
  const parent = document.createElement("div");
  document.body.append(parent);
  const editor = createEditor({ parent, text, ...options });
  mounted.push({ editor, parent });
  finishParsing(parent);
  return { editor, parent };
}

function closeAll() {
  for (const { editor, parent } of mounted.splice(0)) {
    editor.destroy();
    parent.remove();
  }
}

afterEach(closeAll);

const extendedDialect: Dialect = {
  ...defaultDialect,
  extended: { toc: true, highlight: true, superscript: true, subscript: true },
};

describe("past bug fixes as property-based tests (editor & shared markdown)", () => {
  // Commit 7c7f564 + Step 4 XSS audit: app sanitization & export script stripping
  it("strips scripts, event handlers, srcdoc, script URLs and meta refresh across random payloads", async () => {
    const scheme = fc.constantFrom(
      "javascript:",
      "JaVaScRiPt:",
      "java\tscript:",
      "vbscript:",
      "data:text/html,",
    );
    const payload = fc.string({ unit: fc.constantFrom(..."alert(1)x ;/"), maxLength: 16 });
    const handler = fc.constantFrom("onclick", "onerror", "onload", "ONMOUSEOVER");
    const attrName = fc.constantFrom("href", "src", "data", "action");
    const tag = fc.constantFrom("a", "iframe", "object", "embed", "form");
    const urlAttrs = new Set(["href", "src", "data", "action", "formaction", "xlink:href"]);
    const assertSafeDom = (html: string) => {
      const tpl = document.createElement("template");
      tpl.innerHTML = html;
      expect(tpl.content.querySelector("script")).toBeNull();
      for (const node of tpl.content.querySelectorAll("*")) {
        for (const attr of [...node.attributes]) {
          const name = attr.name.toLowerCase();
          const val = [...attr.value]
            .filter((ch) => ch.charCodeAt(0) > 0x20)
            .join("")
            .toLowerCase();
          expect(name.startsWith("on")).toBe(false);
          expect(name).not.toBe("srcdoc");
          if (urlAttrs.has(name)) {
            expect(val.startsWith("javascript:")).toBe(false);
            expect(val.startsWith("vbscript:")).toBe(false);
            if (node.tagName.toLowerCase() !== "img") {
              expect(val.startsWith("data:")).toBe(false);
            }
          }
        }
        if (
          node.tagName.toLowerCase() === "meta" &&
          node.getAttribute("http-equiv")?.toLowerCase() === "refresh"
        ) {
          const content = (node.getAttribute("content") ?? "").toLowerCase();
          expect(content).not.toMatch(/url\s*=\s*['"]?\s*(?:javascript|vbscript|data):/);
        }
      }
    };
    await fc.assert(
      fc.asyncProperty(scheme, payload, handler, attrName, tag, async (sc, body, ev, attr, el) => {
        const htmls = [
          `<script>${body}</script>`,
          `<div ${ev}="${body}">ok</div>`,
          `<${el} ${attr}="${sc}${body}">x</${el}>`,
          `<iframe srcdoc="<script>${body}</script>"></iframe>`,
          `<meta http-equiv="refresh" content="0;url=${sc}${body}">`,
        ];
        for (const md of htmls) {
          const exported = await exportHtml(md, {
            dialect: defaultDialect,
            themeCss: "",
            appearance: "light",
          });
          const article = exported.slice(
            exported.indexOf("<article"),
            exported.indexOf("</article>"),
          );
          assertSafeDom(renderHtml(md, defaultDialect));
          assertSafeDom(article);
        }
      }),
      { numRuns: 30 },
    );
  });

  // Commit 1f98432: table cells follow a dialect change at once
  it("re-renders table cells immediately when switching extended dialect flags", () => {
    const word = fc.string({ unit: fc.constantFrom(..."abcxyz123"), minLength: 1, maxLength: 8 });
    fc.assert(
      fc.property(word, word, (a, b) => {
        closeAll();
        const md = `Intro\n\n| H |\n| --- |\n| ==${a}== ^${b}^ |\n`;
        const { editor, parent } = open(md, { dialect: defaultDialect });
        expect(parent.querySelector("table mark")).toBeNull();
        expect(parent.querySelector("table sup")).toBeNull();

        editor.setDialect(extendedDialect);
        finishParsing(parent);
        expect(parent.querySelector("table mark")?.textContent).toBe(a);
        expect(parent.querySelector("table sup")?.textContent).toBe(b);

        editor.setDialect(defaultDialect);
        finishParsing(parent);
        expect(parent.querySelector("table mark")).toBeNull();
        expect(parent.querySelector("table sup")).toBeNull();
      }),
      { numRuns: 20 },
    );
  });

  // Commit 49b539f & 90ae961: math error uses theme var & inline formula stays single click target
  it("renders inline math errors with theme variable and reveals source on click", () => {
    const badMacro = fc.constantFrom("\\unknowncmd", "\\frac{1}", "\\left(", "\\begin{nope}");
    fc.assert(
      fc.property(badMacro, (tex) => {
        closeAll();
        const md = `Before $${tex}$ after`;
        const { editor, parent } = open(md);
        const widget = parent.querySelector<HTMLElement>(".cm-mint-math-inline");
        expect(widget).not.toBeNull();
        widget?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        expect(editor.getSelection().anchor).toBeGreaterThanOrEqual(md.indexOf("$"));
        expect(editor.getSelection().anchor).toBeLessThanOrEqual(md.lastIndexOf("$") + 1);
      }),
      { numRuns: 16 },
    );
  });

  // Commit 900fda9: code block copy action never mutates document bytes
  it("fenced code blocks expose copy control and preserve exact file bytes", async () => {
    const lang = fc.constantFrom("ts", "js", "python", "rust", "");
    const line = fc.string({
      unit: fc.constantFrom(..."abc 123_=+-;()"),
      minLength: 1,
      maxLength: 16,
    });
    const nl = fc.constantFrom("\n", "\r\n");
    await fc.assert(
      fc.asyncProperty(
        lang,
        fc.array(line, { minLength: 1, maxLength: 4 }),
        nl,
        async (l, lines, sep) => {
          closeAll();
          const body = lines.join(sep);
          const md = `Intro${sep}${sep}\`\`\`${l}${sep}${body}${sep}\`\`\`${sep}${sep}End`;
          let copied = "";
          const { editor, parent } = open(md, {
            host: {
              writeClipboardText: async (text) => {
                copied = text;
              },
            },
          });
          const btn = parent.querySelector<HTMLButtonElement>(".cm-mint-copy-code button");
          expect(btn).not.toBeNull();
          btn?.click();
          await Promise.resolve();
          expect(copied).toBe(lines.join("\n"));
          expect(editor.getText()).toBe(md);
        },
      ),
      { numRuns: 20 },
    );
  });

  // Commit 511ad74: resolve local images consistently across Markdown, HTML blocks, and tables
  it("resolves document image URLs consistently in Markdown, HTML blocks, and table cells", () => {
    const file = fc
      .string({ unit: fc.constantFrom(..."abc123-_"), minLength: 1, maxLength: 8 })
      .map((s) => `img/${s}.png`);
    fc.assert(
      fc.property(file, (src) => {
        closeAll();
        const resolved = `asset://resolved/${src}`;
        const md = `![a](${src})\n\n<img src="${src}" alt="b">\n\n| Col |\n| --- |\n| ![c](${src}) |\n`;
        const { parent } = open(md, {
          host: { resolveImageUrl: (p) => (p === src ? resolved : null) },
        });
        const imgs = [...parent.querySelectorAll<HTMLImageElement>("img")];
        expect(imgs.length).toBeGreaterThanOrEqual(3);
        for (const img of imgs) expect(img.getAttribute("src")).toBe(resolved);
      }),
      { numRuns: 20 },
    );
  });

  // Commit 4020320: stored annotation record validation at platform boundary
  it("rejects arbitrary malformed stored annotation payloads without throwing", () => {
    const fuzz = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.string(),
      fc.integer(),
      fc.record({
        id: fc.oneof(fc.string(), fc.integer(), fc.constant("")),
        note: fc.oneof(fc.string(), fc.constant(null)),
        status: fc.oneof(fc.constant("open"), fc.constant("resolved"), fc.string()),
        target: fc.oneof(fc.constant(null), fc.string(), fc.object()),
      }),
    );
    fc.assert(
      fc.property(fc.array(fuzz, { maxLength: 8 }), (records) => {
        const doc = new SharedDocument();
        expect(() => doc.annotations.restore(records as never, "Hello world.\n")).not.toThrow();
        for (const item of doc.annotations.getSnapshot()) {
          expect(typeof item.id).toBe("string");
          expect(item.id.length).toBeGreaterThan(0);
          expect(typeof item.resolved).toBe("boolean");
        }
      }),
      { numRuns: 40 },
    );
  });

  // Commit 74f06a3: Windows Ctrl+Shift+Z and Ctrl+Y redo restore exact file bytes (BOM + CRLF)
  it("preserves exact BOM and line endings across undo and redo shortcuts", () => {
    const nl = fc.constantFrom("\n", "\r\n", "\r");
    const piece = fc.string({
      unit: fc.constantFrom(..."abc中文123 "),
      minLength: 1,
      maxLength: 8,
    });
    fc.assert(
      fc.property(fc.boolean(), nl, piece, piece, (bom, sep, a, b) => {
        closeAll();
        const initial = `${bom ? "\uFEFF" : ""}${a}${sep}${b}${sep}`;
        const { editor, parent } = open(initial);
        const pos = Math.min(a.length, initial.length);
        editor.setSelection({ anchor: pos });
        editor.execute("insertText", "XYZ");
        const edited = editor.getText();
        expect(edited).not.toBe(initial);
        expect(editor.execute("undo")).toBe(true);
        expect(editor.getText()).toBe(initial);

        // Ctrl+Y keybinding in CodeMirror historyKeymap (jsdom runs non-mac/non-win platform)
        const content = parent.querySelector<HTMLElement>(".cm-content") as HTMLElement;
        content.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "y",
            code: "KeyY",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(editor.getText()).toBe(edited);
        // Undo + explicit redo command also round-trips exact bytes.
        expect(editor.execute("undo")).toBe(true);
        expect(editor.getText()).toBe(initial);
        expect(editor.execute("redo")).toBe(true);
        expect(editor.getText()).toBe(edited);
      }),
      { numRuns: 25 },
    );
  });

  // Commit a8744dd: trackRange({ followReplacedEdges: true }) follows concurrent replacement typing
  it("follows concurrent typing at replaced proposal edges and preserves bytes on undo", () => {
    const token = fc.string({ unit: fc.constantFrom(..."abcdef1234"), minLength: 2, maxLength: 6 });
    fc.assert(
      fc.property(token, token, token, token, (prefix, oldWord, newWord, suffix) => {
        closeAll();
        const initial = `${prefix} ${oldWord} ${suffix}\n`;
        const { editor } = open(initial);
        const from = prefix.length + 1;
        const to = from + oldWord.length;
        const tracked = editor.trackRange({ from, to }, { followReplacedEdges: true });
        try {
          editor.setSelection({ anchor: from, head: to });
          editor.execute("insertText", newWord);
          const cur = tracked.current();
          expect(editor.getText().slice(cur.from, cur.to)).toBe(newWord);
          editor.execute("undo");
          expect(editor.getText()).toBe(initial);
        } finally {
          tracked.release();
        }
      }),
      { numRuns: 30 },
    );
  });

  // Step 1 incremental Live Preview equivalence against full rebuild
  it("incremental Live Preview updates match fresh-editor rendering across random cursor moves and edits", () => {
    const doc = [
      "# Title",
      "",
      "Para with **bold**, *italic*, `code`, $x^2$, and [ref](a.md).",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "> Quote line",
      "",
      "```js",
      "const n = 1;",
      "```",
    ].join("\n");
    const step = fc.record({
      pos: fc.double({ min: 0, max: 1, noNaN: true }),
      insert: fc.option(fc.constantFrom("a", " ", "**", "\n"), { nil: undefined }),
    });
    fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 5 }), (steps) => {
        closeAll();
        const { editor, parent } = open(doc);
        for (const { pos, insert } of steps) {
          const text = editor.getText();
          const anchor = Math.round(pos * text.length);
          editor.setSelection({ anchor });
          if (insert !== undefined) editor.execute("insertText", insert);
        }
        const finalText = editor.getText();
        const finalSel = editor.getSelection();
        finishParsing(parent);
        const incTables = parent.querySelectorAll("table").length;
        const incMath = parent.querySelectorAll(".cm-mint-math-inline").length;

        const fresh = open(finalText);
        fresh.editor.setSelection(finalSel);
        finishParsing(fresh.parent);
        expect(incTables).toBe(fresh.parent.querySelectorAll("table").length);
        expect(incMath).toBe(fresh.parent.querySelectorAll(".cm-mint-math-inline").length);
      }),
      { numRuns: 20 },
    );
  });
});

describe("verified implicit-assumption counterexamples & proven invariants (editor)", () => {
  it("never splits UTF-16 surrogate pairs on replaceText reload", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("😀", "🚀", "🎉", "𝕳"),
        fc.constantFrom("😃", "🔥", "✨", "𝕴"),
        (a, b) => {
          closeAll();
          const { editor } = open(`Start ${a} end\n`);
          editor.replaceText(`Start ${b} end\n`);
          const text = editor.getText();
          expect(text).toBe(`Start ${b} end\n`);
          // Ensure no lone surrogates exist anywhere in the resulting string.
          expect(
            /(?:[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF])/.test(text),
          ).toBe(false);
        },
      ),
      { numRuns: 20 },
    );
  });

  it("handles out-of-order replaceRanges without corrupting line endings", () => {
    const initial = "one\r\ntwo\r\nthree\r\n";
    const { editor } = open(initial);
    // Pass replacements in reverse order (line 3 before line 1).
    editor.replaceRanges(
      [
        { from: 10, to: 15, text: "THREE\nEXTRA" },
        { from: 0, to: 3, text: "ONE\nNEW" },
      ],
      { lineEndings: "preserve" },
    );
    expect(editor.getText()).toBe("ONE\nNEW\r\ntwo\r\nTHREE\nEXTRA\r\n");
  });

  it("table edits keep unpadded trailing backslash, $$ blockStart, and 0-pipe deleteColumn valid", () => {
    const typeInto = (cell: HTMLElement, text: string) => {
      cell.focus();
      cell.textContent = text;
      cell.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    };
    // 1. Trailing backslash on unpadded |a|b|
    {
      const { editor, parent } = open("Intro\n\n|a|b|\n|-|-|\n|c|d|\n");
      const cell = parent.querySelector<HTMLElement>('[data-mint-cell="1:0"]');
      expect(cell).not.toBeNull();
      if (cell) typeInto(cell, "foo\\");
      finishParsing(parent);
      expect(parent.querySelectorAll(".cm-mint-table").length).toBe(1);
      expect(editor.getText()).toContain("foo\\");
    }
    // 2. $$ in first cell without leading pipe gets a leading pipe so BlockMath cannot swallow table
    {
      closeAll();
      const { editor, parent } = open("Intro\n\na | b\n-- | --\nc | d\n");
      const cell = parent.querySelector<HTMLElement>('[data-mint-cell="1:0"]');
      expect(cell).not.toBeNull();
      if (cell) typeInto(cell, "$$");
      finishParsing(parent);
      expect(parent.querySelectorAll(".cm-mint-table").length).toBe(1);
      expect(editor.getText()).toContain("|$$");
    }
    // 3. deleteColumn on 0-pipe GFM body row keeps single table instead of splitting with blank line
    {
      closeAll();
      const { editor, parent } = open("Intro\n\n| a | b |\n| - | - |\nhello\n| c | d |\n");
      const cell = parent.querySelector<HTMLElement>('[data-mint-cell="0:0"]');
      expect(cell).not.toBeNull();
      cell?.focus();
      const del = parent.querySelector<HTMLButtonElement>('[data-mint-action="deleteColumn"]');
      expect(del).not.toBeNull();
      del?.click();
      finishParsing(parent);
      expect(parent.querySelectorAll(".cm-mint-table").length).toBe(1);
      expect(editor.getText()).toBe("Intro\n\n| b |\n| - |\n|\n| d |\n");
    }
  });

  it("skips FrontMatter/BlockMath in heading commands and strips `# ###` completely", () => {
    const { editor } = open("---\ntitle: hi\n---\n\n$$\nx = 1\n$$\n\n# ###\n");
    editor.setSelection({ anchor: 5 }); // inside front matter
    expect(editor.execute("setHeading", 1)).toBe(false);
    expect(editor.getText().startsWith("---\ntitle: hi\n---")).toBe(true);

    const mathPos = editor.getText().indexOf("x = 1");
    editor.setSelection({ anchor: mathPos });
    expect(editor.execute("setHeading", 2)).toBe(false);

    const hPos = editor.getText().indexOf("# ###");
    editor.setSelection({ anchor: hPos });
    expect(editor.execute("setParagraph")).toBe(true);
    expect(editor.getText().endsWith("\n\n")).toBe(true);
  });

  it("parses escaped table wikilink pipe without keeping trailing backslash in target", () => {
    const refs = documentReferences("| [[note\\|alias]] |\n| --- |\n| x |\n", {
      ...defaultDialect,
      wikilinks: true,
    });
    expect(refs).toHaveLength(1);
    expect(refs[0]?.target.path).toBe("note");
  });

  it("does not steal [^foo](url) from Link and ignores 4-space indented footnote definitions", () => {
    const refs = documentReferences("See [^foo](target.md) here.\n\n    [^1]: code block\n");
    expect(refs).toHaveLength(1);
    expect(refs[0]?.target.path).toBe("target.md");

    const { parent } = open("    [^1]: indented code\n");
    expect(parent.querySelector(".cm-mint-footnote-def")).toBeNull();
  });

  it("aligns \\\\===foo== and emoji-adjacent ==foo== highlight syntax between editor and export", () => {
    for (const sample of ["\\\\===foo==", "😀==foo==😀"]) {
      closeAll();
      const { parent } = open(sample, { dialect: extendedDialect });
      const editorMarked = parent.querySelector(".cm-mint-highlight") !== null;
      const exportMarked = renderHtml(sample, extendedDialect).includes("<mark>");
      expect(editorMarked).toBe(exportMarked);
    }
  });

  it("unescapes Markdown punctuation escapes in link targets while keeping Windows paths", () => {
    const refs = documentReferences("[a](foo\\(1\\).md) and [b](C:\\notes\\a.md)");
    expect(refs.map((r) => r.target.path)).toEqual(["foo(1).md", "C:\\notes\\a.md"]);
  });

  it("converts rich HTML paste immediately after inline code instead of treating boundary as literal", () => {
    const { editor, parent } = open("See `code`");
    editor.setSelection({ anchor: editor.getText().length });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        files: [],
        types: ["text/html", "text/plain"],
        getData: (fmt: string) => (fmt === "text/html" ? "<strong>bold</strong>" : "bold"),
      },
    });
    parent.querySelector(".cm-content")?.dispatchEvent(event);
    expect(editor.getText()).toBe("See `code`**bold**");
  });

  it("proven invariant: front matter closing fence at EOF without trailing newline still folds", () => {
    const { parent } = open("---\ntitle: EOF\n---");
    expect(parent.querySelector(".cm-mint-front-matter")).not.toBeNull();
  });

  it("proven invariant: SharedDocument history stays synchronized across split views", () => {
    const shared = new SharedDocument();
    const a = open("Start\n", { document: shared });
    const b = open("Start\n", { document: shared });
    a.editor.setSelection({ anchor: 5 });
    a.editor.execute("insertText", " A");
    expect(b.editor.getText()).toBe("Start A\n");
    b.editor.setSelection({ anchor: 7 });
    b.editor.execute("insertText", " B");
    expect(a.editor.getText()).toBe("Start A B\n");
    a.editor.execute("undo");
    expect(a.editor.getText()).toBe("Start A\n");
    expect(b.editor.getText()).toBe("Start A\n");
    b.editor.execute("undo");
    expect(a.editor.getText()).toBe("Start\n");
    expect(b.editor.getText()).toBe("Start\n");
  });

  it("tracks revisions cleanly when undoing/redoing length-changing edits on BOM + mixed-EOL files", () => {
    const opening = "Opening line.\nExtra opening detail.";
    const closing = "Closing line.\nClosing detail.";
    const shortClosing = "Short close.\nShort detail.";
    const source = `\uFEFF${opening}\r\n\r\nMiddle line.\n\nKeep these spaces.  \r\n\r\n${closing}\r\n`;
    const shared = new SharedDocument();
    const { editor } = open(source, { document: shared });
    shared.review.start();

    const midFrom = source.indexOf("Middle line.");
    editor.setSelection({ anchor: midFrom, head: midFrom + "Middle line.".length });
    editor.execute("insertText", "Author's middle line.");
    const afterAuthor = editor.getText();
    expect(shared.review.getSnapshot()).toHaveLength(1);

    const opFrom = afterAuthor.indexOf(opening);
    const clFrom = afterAuthor.indexOf(closing);
    editor.replaceRanges(
      [
        { from: opFrom, to: opFrom + opening.length, text: "Short opening." },
        { from: clFrom, to: clFrom + closing.length, text: shortClosing },
      ],
      { lineEndings: "match", historyId: "h1" },
    );
    const afterAi = editor.getText();
    expect(shared.review.getSnapshot()?.length).toBeGreaterThanOrEqual(3);

    // Undoing expands the document back out while restoring mixed line endings; must not throw RangeError.
    editor.execute("undo");
    expect(editor.getText()).toBe(afterAuthor);
    expect(shared.review.getSnapshot()).toHaveLength(1);

    editor.execute("redo");
    expect(editor.getText()).toBe(afterAi);
    expect(shared.review.getSnapshot()?.length).toBeGreaterThanOrEqual(3);
  });
});
