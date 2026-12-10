// Property-based regression & implicit-assumption verification suite for @mint/markdown.
import { describe, expect, it } from "vitest";
import {
  type Dialect,
  defaultDialect,
  exportHtml,
  htmlToMarkdown,
  markdownHeadings,
  markdownTasks,
  renderHtml,
} from "../src/index.ts";

/** Seeded deterministic PRNG (Mulberry32) so property runs are reproducible. */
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

const fullDialect: Dialect = {
  ...defaultDialect,
  extended: { toc: true, highlight: true, superscript: true, subscript: true },
};

describe("markdown property-based regressions and implicit assumptions", () => {
  it("never throws on malformed percent-encoded fragment links across 100 generated documents", async () => {
    const rng = mulberry32(0x1a2b3c);
    const badFragments = ["#100%", "#%ZZ", "#a%2", "#%E0%A4%A", "#foo%20bar", "#%"];
    for (let i = 0; i < 100; i++) {
      const frag = pick(rng, badFragments);
      const md = `# Heading ${i}\n\n[broken](${frag}) and <a href="${frag}">raw</a>\n`;
      expect(() => renderHtml(md, fullDialect)).not.toThrow();
      await expect(
        exportHtml(md, { dialect: fullDialect, themeCss: "", appearance: "light" }),
      ).resolves.toContain("<article");
    }
  });

  it("strips all active script vectors in exportHtml across 120 fuzzed inputs", async () => {
    const rng = mulberry32(0x4d5e6f);
    const vectors = [
      (s: string) => `<iframe srcdoc="<script>${s}</script>"></iframe>`,
      (s: string) => `<object data="javascript:${s}"></object>`,
      (s: string) => `<iframe src="data:text/html,<script>${s}</script>"></iframe>`,
      (s: string) => `<embed src="data:image/svg+xml,<svg onload=${s}>">`,
      (s: string) => `<meta http-equiv="refresh" content="0;url=javascript:${s}">`,
      (s: string) => `<a href="java\tscript:${s}">click</a>`,
      (s: string) => `<div onPointerOver="${s}">hi</div>`,
    ];
    for (let i = 0; i < 120; i++) {
      const payload = `alert(${i})`;
      const html = await exportHtml(pick(rng, vectors)(payload), {
        dialect: defaultDialect,
        themeCss: "",
        appearance: "light",
      });
      const body = html.slice(html.indexOf("<article"), html.indexOf("</article>"));
      expect(body.toLowerCase()).not.toContain("<script");
      expect(body.toLowerCase()).not.toContain("srcdoc");
      expect(body.toLowerCase()).not.toContain("javascript:");
      expect(body.toLowerCase()).not.toContain("data:text/html");
      expect(body.toLowerCase()).not.toContain("data:image/svg");
      expect(body.toLowerCase()).not.toMatch(/\son[a-z]+\s*=/);
    }
    // Safe embedded <img src="data:image/png;base64,..."> must remain intact.
    const safeImg = await exportHtml('<img src="data:image/png;base64,AAAA" alt="ok">', {
      dialect: defaultDialect,
      themeCss: "",
      appearance: "light",
    });
    expect(safeImg).toContain("data:image/png;base64,AAAA");
  });

  it("htmlToMarkdown handles empty/whitespace/escaped sub/sup and strips scripts in bareTable", () => {
    expect(htmlToMarkdown("<p><sub></sub><sup></sup></p>", fullDialect)).toBe("");
    expect(htmlToMarkdown("<p><sup>hello world</sup></p>", fullDialect).trim()).toBe("hello world");
    expect(htmlToMarkdown("<p><sup>a^b</sup></p>", fullDialect).trim()).toBe("^a\\^b^");
    expect(htmlToMarkdown("<p><sub>a~b</sub></p>", fullDialect).trim()).toBe("~a\\~b~");

    const noGfm: Dialect = { ...defaultDialect, gfm: false };
    const pastedTable = htmlToMarkdown(
      "<table><tr><td><script>alert(1)</script><iframe src='x'></iframe>safe</td></tr></table>",
      noGfm,
    );
    expect(pastedTable.toLowerCase()).not.toContain("<script");
    expect(pastedTable.toLowerCase()).not.toContain("<iframe");
    expect(pastedTable).toContain("safe");
  });

  it("markdownHeadings skips YAML front matter, $$ display math, and fenced code across 150 docs", () => {
    const rng = mulberry32(0x789abc);
    const endings = ["\n", "\r\n", "\r"] as const;
    for (let i = 0; i < 150; i++) {
      const nl = pick(rng, endings);
      const bom = rng() < 0.3 ? "\uFEFF" : "";
      const expected: string[] = [];
      const parts: string[] = [];
      if (rng() < 0.6) {
        parts.push("---", "title: Fake Setext", "---", "");
      }
      if (rng() < 0.5) {
        parts.push("$$", "# Not A Heading", "a = b", "---", "$$", "");
      }
      if (rng() < 0.5) {
        parts.push("```md", "# Code Heading", "```", "");
      }
      const count = 1 + Math.floor(rng() * 5);
      for (let h = 0; h < count; h++) {
        const lvl = 1 + Math.floor(rng() * 6);
        const title = `Section ${i}_${h}`;
        expected.push(title);
        parts.push(`${"#".repeat(lvl)} ${title}`, "", "Body text here.", "");
      }
      const md = bom + parts.join(nl);
      const headings = markdownHeadings(md);
      expect(headings.map((h) => h.text)).toEqual(expected);
    }
  });

  it("markdownTasks always reports valid non-inverted ranges and skips code/front matter across 150 docs", () => {
    const rng = mulberry32(0xdeadbeef);
    const endings = ["\n", "\r\n", "\r"] as const;
    for (let i = 0; i < 150; i++) {
      const nl = pick(rng, endings);
      const bom = rng() < 0.3 ? "\uFEFF" : "";
      const parts = [
        "---",
        "note: - [ ] not a task",
        "---",
        "",
        "```",
        "- [ ] inside fence",
        "```",
        "",
      ];
      const expectedLabels: string[] = [];
      const n = 1 + Math.floor(rng() * 4);
      for (let k = 0; k < n; k++) {
        const checked = rng() < 0.5;
        const wrapped = rng() < 0.35;
        const label = `Task ${i}_${k}`;
        expectedLabels.push(label);
        if (wrapped) {
          parts.push(`- [${checked ? "x" : " "}]`, `  ${label}`);
        } else {
          parts.push(`- [${checked ? "x" : " "}] ${label}`);
        }
      }
      const md = bom + parts.join(nl);
      const tasks = markdownTasks(md);
      expect(tasks.map((t) => t.label)).toEqual(expectedLabels);
      for (const task of tasks) {
        expect(task.location.from).toBeGreaterThanOrEqual(0);
        expect(task.location.from).toBeLessThanOrEqual(task.location.to);
        expect(task.location.to).toBeLessThanOrEqual(task.location.text.length);
      }
    }
  });

  it("multiple [TOC] blocks receive independent HAST subtrees (no shared mutation)", () => {
    const md = "[TOC]\n\n# Alpha\n\n## Beta\n\n[TOC]\n";
    const html = renderHtml(md, fullDialect);
    const navMatches = html.match(/<nav class="toc">/g) ?? [];
    expect(navMatches).toHaveLength(2);
    // linkPrefixedIds must prefix each anchor ONCE (never #user-content-user-content-alpha).
    expect(html).not.toContain("user-content-user-content-");
    expect(html.match(/#user-content-alpha/g)?.length).toBe(2);
  });

  it("O(N) highlight resolver matches expected <mark> spans across randomized == runs", () => {
    const rng = mulberry32(0x55aa55);
    for (let i = 0; i < 80; i++) {
      const count = 1 + Math.floor(rng() * 15);
      const words = Array.from({ length: count }, (_, idx) => `w${idx}`);
      const md = words.map((w) => `==${w}==`).join(" ");
      const html = renderHtml(md, fullDialect);
      for (const w of words) expect(html).toContain(`<mark>${w}</mark>`);
    }
  });
});
