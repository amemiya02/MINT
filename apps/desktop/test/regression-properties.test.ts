// @vitest-environment jsdom
// Property-based regression & implicit-assumption test suite for @mint/desktop.
import { defaultDialect } from "@mint/markdown";
import { describe, expect, it } from "vitest";
import {
  planFolderChanges,
  revertFolderBatch,
  writeFolderBatch,
} from "../src/ai/folder-changes.ts";
import { fitReplacement, selectionEdits } from "../src/ai/selection-edits.ts";
import { compareSource } from "../src/ai/source-comparison.ts";
import { draftText, readDraftPassages } from "../src/ai/source-passages.ts";
import { createAnnotationStorage } from "../src/annotations/annotation-storage.ts";
import { FolderIndex } from "../src/folder/folder-index.ts";
import { type MoveStep, moveEdits, previewMove } from "../src/folder/move-links.ts";
import { indexWikilinks } from "../src/folder/wikilinks.ts";
import {
  isWithin,
  joinPath,
  parentPath,
  rebasePath,
  relativePath,
  resolveFrom,
  separatorOf,
} from "../src/paths.ts";
import { createIgnoreRules } from "../src/platform/gitignore.ts";
import { createMemoryPlatform } from "../src/platform/memory.ts";
import type { Platform } from "../src/platform/platform.ts";
import { sortedBy, tagsOf } from "../src/plugins/folder-properties.ts";
import { kanbanColumns, withStatus } from "../src/plugins/kanban-status.ts";
import { encodeLatex } from "../src/plugins/latex.ts";
import { createFuzzyMatcher, prepareFuzzyTarget } from "../src/quick-open/fuzzy.ts";
import { createTabStore } from "../src/tabs/tab-store.ts";
import { builtinThemes } from "../src/theme/catalog.ts";

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function randWord(rng: () => number, min = 1, max = 8): string {
  const alpha = "abcdefghij0123456789-_";
  const len = min + Math.floor(rng() * (max - min + 1));
  let out = "";
  for (let i = 0; i < len; i++) out += alpha[Math.floor(rng() * alpha.length)];
  return out;
}

describe("paths.ts algebraic properties and cross-platform counterexamples (88c57c6, 8a0f278)", () => {
  it("maintains separator purity, containment, drive-case insensitivity, and UNC root preservation", () => {
    const rng = mulberry32(0x112233);
    const roots = ["/notes", "C:\\notes", "\\\\server\\share\\notes"] as const;
    for (let i = 0; i < 120; i++) {
      const root = pick(rng, roots);
      const segs = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => randWord(rng, 2, 6));
      const rel = `${segs.join("/")}.md`;
      const joined = joinPath(root, rel);
      expect(isWithin(joined, root)).toBe(true);
      // joinPath must never mix `/` and `\` separators on Windows or POSIX paths.
      if (separatorOf(root) === "\\") expect(joined).not.toContain("/");
      else expect(joined).not.toContain("\\");
      expect(relativePath(root, joined)).toBe(rel);
      expect(resolveFrom(joined, ".")).toBe(parentPath(joined));
    }
    // Counterexample regressions
    expect(relativePath("C:\\notes", "c:\\notes\\a.md")).toBe("a.md");
    expect(resolveFrom("\\\\server\\share\\dir\\a.md", "../../../../x.md")).toBe(
      "\\\\server\\share\\x.md",
    );
    expect(resolveFrom("/a.md", ".")).toBe("/");
    expect(resolveFrom("C:\\a.md", ".")).toBe("C:\\");
    expect(rebasePath("/a/b.md", "/", "/new")).toBe("/new/a/b.md");
    expect(joinPath("C:\\notes", "sub/chapter.md")).toBe("C:\\notes\\sub\\chapter.md");
  });
});

describe("fuzzy matcher prepared-vs-direct equivalence across 500 random inputs", () => {
  it("createFuzzyMatcher.matchPrepared agrees identically with match", () => {
    const rng = mulberry32(0x445566);
    const paths = Array.from({ length: 100 }, () => {
      const dir = randWord(rng, 3, 8);
      const sub = randWord(rng, 3, 8);
      const file = `${randWord(rng, 3, 10)}.md`;
      return `${dir}/${sub}/${file}`;
    });
    const prepared = paths.map(prepareFuzzyTarget);
    for (let q = 0; q < 5; q++) {
      const query = q === 0 ? "" : randWord(rng, 2, 5).toUpperCase();
      const matcher = createFuzzyMatcher(query);
      for (let i = 0; i < paths.length; i++) {
        const target = prepared[i];
        const path = paths[i];
        if (!target || path === undefined) continue;
        expect(matcher.matchPrepared(target)).toEqual(matcher.match(path));
      }
    }
  });
});

describe("selectionEdits & fitReplacement properties (ed8b08d + CRLF preservation)", () => {
  it("applying all selectionEdits transforms before into fitReplacement and preserves pure CRLF", () => {
    const rng = mulberry32(0x778899);
    for (let i = 0; i < 100; i++) {
      const crlf = rng() < 0.5;
      const sep = crlf ? "\r\n" : "\n";
      const beforeLines = Array.from({ length: 1 + Math.floor(rng() * 5) }, () =>
        randWord(rng, 2, 8),
      );
      const afterLines = beforeLines.map((l) => (rng() < 0.5 ? `${l}_ed` : l));
      if (rng() < 0.3) afterLines.push(`added_${i}`);
      const before = beforeLines.join(sep);
      const proposal = `\n${afterLines.join("\n")}\n`;
      const edits = selectionEdits(before, proposal);
      let applied = before;
      for (let e = edits.length - 1; e >= 0; e--) {
        const edit = edits[e];
        if (!edit) continue;
        expect(applied.slice(edit.from, edit.to)).toBe(edit.before);
        if (crlf && before.includes("\r\n")) expect(/(?<!\r)\n/.test(edit.after)).toBe(false);
        applied = applied.slice(0, edit.from) + edit.after + applied.slice(edit.to);
      }
      expect(applied.replace(/\r\n/g, "\n")).toBe(
        fitReplacement(before, proposal).replace(/\r\n/g, "\n"),
      );
    }
  });
});

describe("source passages & stale quote comparison properties (3dd8c12, 29186f7)", () => {
  it("flags revised lines repeating old quotes, preserves unclosed prose, and matches CRLF quotes", () => {
    // 3dd8c12: revised line still embeds old quote
    const sent = "Alpha metric is 10.\nBeta metric is 20.\n";
    const revised = "Correction: Alpha metric is 10. Updated to 15.\nBeta metric is 20.\n";
    const result = compareSource(
      { name: "data.md", quote: "Alpha metric is 10.", line: 1 },
      revised,
      sent,
    );
    expect(result).toBe("Correction: Alpha metric is 10. Updated to 15.");

    // Unclosed <source-passages> must never truncate user prose.
    const prose = "The prompt mentions <source-passages> in documentation.";
    expect(draftText(prose)).toBe(prose);

    // Multi-line CRLF quote & CRLF front matter
    const reply =
      "---\r\ntitle: Note\r\n---\r\n\r\nClaim one.\r\n\r\n<source-passages>\n" +
      JSON.stringify([{ claim: "Claim one.", material: 1, quote: "line A\nline B" }]) +
      "\n</source-passages>";
    const parsed = readDraftPassages(reply, defaultDialect, {
      materials: [{ name: "src.md", text: "line A\r\nline B\r\n" }],
    });
    expect(parsed.passages).toHaveLength(1);
    expect(parsed.passages[0]?.claim).toBe("Claim one.");
    expect(parsed.passages[0]?.excerpts).toHaveLength(1);
    expect(parsed.passages[0]?.excerpts[0]?.line).toBe(1);
  });
});

describe("folder batch changes, wikilinks, and move-links properties (a73f3d5, 8a0f278)", () => {
  it("writeFolderBatch followed by revertFolderBatch restores randomized folder changes cleanly", async () => {
    const rng = mulberry32(0xabcdef);
    for (let run = 0; run < 12; run++) {
      const root = "/book";
      const aText = `# A ${run}\n`;
      const bText = `# B ${run}\n`;
      const initialFiles: Record<string, string> = {
        "/book/a.md": aText,
        "/book/b.md": bText,
      };
      const platform = createMemoryPlatform({ files: initialFiles });
      const store = createTabStore({
        platform,
        askUnsaved: async () => "cancel",
        askSavePath: async () => null,
      });
      const docs = [
        { path: "a.md", text: aText },
        { path: "b.md", text: bText },
      ];
      const newName = `c_${randWord(rng, 2, 4)}.md`;
      const proposed = planFolderChanges(
        root,
        docs,
        [
          { path: newName, text: `# New ${run}\n` },
          { path: "a.md", text: `# A ${run} updated\nSee [new](${newName}).\n` },
          { from: "b.md", path: `b_${run}.md`, text: `# B ${run} moved\n` },
        ],
        Object.keys(initialFiles),
        defaultDialect,
      );
      const written = await writeFolderBatch(platform, store, root, proposed);
      expect(written.every((c) => c.status === "applied")).toBe(true);
      expect(platform.files.has(`/book/${newName}`)).toBe(true);
      expect(platform.files.has(`/book/b_${run}.md`)).toBe(true);
      expect(platform.files.has("/book/b.md")).toBe(false);

      const reverted = await revertFolderBatch(platform, store, root, written);
      expect(reverted.every((c) => c.status === "reverted")).toBe(true);
      expect(platform.files.get("/book/a.md")).toBe(initialFiles["/book/a.md"]);
      expect(platform.files.get("/book/b.md")).toBe(initialFiles["/book/b.md"]);
      expect(platform.files.has(`/book/${newName}`)).toBe(false);
    }
  });

  it("wikilinks handles dotted folder names and mid-path ..; move-links escapes table pipes and Windows drives", async () => {
    const resolve = indexWikilinks("/vault", ["/vault/v1.0/note.md", "/vault/sub/other.md"]);
    expect(resolve("/vault/sub/other.md", "v1.0/note")).toEqual(["/vault/v1.0/note.md"]);
    expect(resolve("/vault/sub/other.md", "sub/../v1.0/note")).toEqual(["/vault/v1.0/note.md"]);

    const platform = createMemoryPlatform({
      files: {
        "/vault/a.md": "| [[target]] |\n| --- |\n| x |\n",
        "/vault/target.md": "# Target\n",
      },
    });
    const preview = await previewMove(
      new FolderIndex(platform, "/vault"),
      { from: "/vault/target.md", to: "/vault/sub/renamed.md", kind: "file" },
      { ...defaultDialect, wikilinks: true },
    );
    const newText = (steps: readonly MoveStep[], path: string) => {
      const step = steps.find((e) => e.from === path);
      return step && "after" in step ? step.after : undefined;
    };
    const edits = moveEdits(preview, new Map());
    expect(newText(edits, "/vault/a.md")).toContain("\\|target]]");

    // Windows drive letter in absolute Markdown link must never become C%3A.
    const winFiles: Record<string, string> = {
      "C:\\notes\\a.md": "[b](C:\\notes\\b.md)\n",
      "C:\\notes\\b.md": "# B\n",
    };
    const winPlatform = {
      listFolderFiles: async () => Object.keys(winFiles),
      readTextFile: async (p: string) => winFiles[p] ?? "",
    } as unknown as Platform;
    const winPreview = await previewMove(
      new FolderIndex(winPlatform, "C:\\notes"),
      { from: "C:\\notes\\b.md", to: "C:\\notes\\sub\\b.md", kind: "file" },
      defaultDialect,
    );
    const winA = newText(moveEdits(winPreview, new Map()), "C:\\notes\\a.md");
    expect(winA).toContain("C:/notes/sub/b.md");
    expect(winA).not.toContain("C%3A");
  });
});

describe("tab-store, annotation-storage, memory platform, gitignore & plugins properties", () => {
  it("tab-store keeps surviving split pane saveable when split opens during async close prompt", async () => {
    const platform = createMemoryPlatform({ files: { "/notes/a.md": "hello\n" } });
    let releasePrompt: (choice: "discard") => void = () => {};
    const store = createTabStore({
      platform,
      askUnsaved: () =>
        new Promise((resolve) => {
          releasePrompt = resolve;
        }),
      askSavePath: async () => null,
    });
    await store.openDocument("/notes/a.md");
    const primary = store.getState().tabs[0];
    expect(primary).toBeDefined();
    if (!primary) return;
    store.markChanged(primary.id);
    const closing = store.close(primary.id);
    // Open a split reference pane while the unsaved prompt is pending.
    store.openInOtherPane(primary.id);
    const refTab = store.getState().tabs.find((t) => t.id !== primary.id);
    expect(refTab).toBeDefined();
    if (!refTab) return;
    releasePrompt("discard");
    await closing;
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getDiskBaseline(refTab.id)).toBe("hello\n");
  });

  it("Save As over an existing file does not resurrect the overwritten file's annotations", async () => {
    const platform = createMemoryPlatform({
      files: { "/notes/a.md": "Doc A\n", "/notes/b.md": "Doc B\n" },
    });
    await platform.updateAnnotations("/notes/b.md", {
      stale: {
        id: "stale",
        kind: "text",
        status: "open",
        note: "Old B note",
        excerpt: "Doc B",
        anchor: { quote: "Doc B", prefix: "", suffix: "" },
        createdAt: 1,
      },
    });
    const store = createTabStore({
      platform,
      askUnsaved: async () => "discard",
      askSavePath: async () => "/notes/b.md",
    });
    const storage = createAnnotationStorage(platform, store, () => {});
    const stop = storage.start();
    try {
      await store.openDocument("/notes/a.md");
      await storage.settled();
      const tab = store.getState().tabs[0];
      expect(tab).toBeDefined();
      if (!tab) return;
      await store.saveAs(tab.id);
      await storage.settled();
      expect(tab.document.annotations.getSnapshot()).toEqual([]);
    } finally {
      stop();
    }
  });

  it("memory platform applyFolderDocumentEdit terminates cleanly with trailing-slash root", async () => {
    const platform = createMemoryPlatform({ files: { "/notes/a.md": "hi\n" } });
    await platform.applyFolderDocumentEdit("/notes/", {
      from: "/notes/sub/new.md",
      to: "/notes/sub/new.md",
      after: "created\n",
    });
    expect(platform.files.get("/notes/sub/new.md")).toBe("created\n");
  });

  it("gitignore supports [0-9] character classes and escaped trailing backslash before space", () => {
    const rules = createIgnoreRules([{ dir: "", text: "chap-[0-9].md\nfoo\\\\ \nbar\\ \n" }]);
    expect(rules.isIgnored("chap-3.md")).toBe(true);
    expect(rules.isIgnored("chap-a.md")).toBe(false);
    expect(rules.isIgnored("foo\\")).toBe(true);
    expect(rules.isIgnored("bar ")).toBe(true);
  });

  it("plugin helpers (encodeLatex, tagsOf, sortedBy, kanbanColumns, withStatus) obey invariants", () => {
    const rng = mulberry32(0x13579b);
    for (let i = 0; i < 40; i++) {
      const status = `state_${randWord(rng, 2, 5)}`;
      const doc = `---\ntitle: Test ${i}\n---\n\nBody\n`;
      const updated = withStatus(doc, status);
      expect(updated).toMatch(new RegExp(`status: "?${status}"?`));
      expect(updated).toContain("Body");
      const cols = kanbanColumns([status, ""], (k) => k);
      expect(cols.some((c) => c.status === status)).toBe(true);
    }
    const items = [
      { id: 1, v: "b" },
      { id: 2, v: "a" },
      { id: 3, v: undefined },
    ];
    expect(sortedBy(items, (x) => x.v, false).map((x) => x.id)).toEqual([2, 1, 3]);
    expect(tagsOf(["a", " b ", "a", "  "])).toEqual(["a", "b"]);
    const tex = encodeLatex({
      title: "Title",
      text: "# Title\n\n| A | B |\n| - | - |\n| 1 | 2 |\n",
      dialect: defaultDialect,
      language: "en",
    });
    expect(tex).toContain("\\section{Title}");
    expect(tex).toContain("\\begin{tabular}");
  });

  it("all 24 built-in themes expose complete light and dark CSS and swatch palettes", () => {
    expect(builtinThemes).toHaveLength(24);
    for (const theme of builtinThemes) {
      expect(theme.css).toContain(":root {");
      expect(theme.css).toContain(':root[data-appearance="dark"] {');
      for (const mode of [theme.swatches.light, theme.swatches.dark]) {
        expect(mode.bg).toMatch(/^#/);
        expect(mode.fg).toMatch(/^#/);
        expect(mode.accent).toMatch(/^#/);
      }
    }
  });
});
