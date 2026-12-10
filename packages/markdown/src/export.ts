import type { Element, Root } from "hast";
import { toHtml } from "hast-util-to-html";
import type { Root as MarkdownRoot, Nodes, Parent } from "mdast";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from "rehype-sanitize";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { type PluggableList, type Plugin, type Processor, unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import type { Dialect, ExtendedSyntax } from "./dialect.ts";
import { highlightFromMarkdown, highlightSyntax } from "./syntax/highlight.ts";
import { syntaxPlugin } from "./syntax/plugin.ts";
import {
  subscriptFromMarkdown,
  subscriptSyntax,
  superscriptFromMarkdown,
  superscriptSyntax,
} from "./syntax/sub-super.ts";
import { tocFromMarkdown, tocPlugins, tocSyntax } from "./syntax/toc.ts";

/**
 * remark plugins for each extended syntax switch. The table is exhaustive, so
 * a new switch fails type checking until the export says how to parse it.
 */
const extendedPlugins: { readonly [K in keyof ExtendedSyntax]: PluggableList } = {
  toc: [syntaxPlugin(tocSyntax, tocFromMarkdown), ...tocPlugins],
  highlight: [syntaxPlugin(highlightSyntax, highlightFromMarkdown)],
  superscript: [syntaxPlugin(superscriptSyntax, superscriptFromMarkdown)],
  subscript: [syntaxPlugin(subscriptSyntax, subscriptFromMarkdown)],
};

/** The remark plugins that parse exactly the syntax enabled in `dialect`. */
function syntaxPlugins(dialect: Dialect): PluggableList {
  const plugins: PluggableList = [];
  // Front matter is metadata: recognised (so it is not read as a rule and a heading) but not rendered.
  if (dialect.frontMatter) plugins.push([remarkFrontmatter, ["yaml"]]);
  // GFM strikethrough is `~~…~~` only, as in the editor; a single `~` belongs to subscript.
  if (dialect.gfm) plugins.push([remarkGfm, { singleTilde: false }]);
  if (dialect.math) plugins.push(remarkMath);
  for (const key of Object.keys(extendedPlugins) as (keyof ExtendedSyntax)[]) {
    if (dialect.extended[key]) plugins.push(...extendedPlugins[key]);
  }
  return plugins;
}

/**
 * What may reach the app's DOM: GitHub's sanitation (no scripts, event handlers,
 * `javascript:` URLs, frames or styles; ids are prefixed with `user-content-` so
 * they cannot clobber globals) plus the elements MINT's own syntax renders to.
 * Presentational HTML of READMEs (`align`, `width`, `height`, `<details>`,
 * `<kbd>`, `<picture>`...) is kept, and so are `data:` images.
 * KaTeX renders after sanitation, from the math code it keeps here.
 */
const appSchema: SanitizeSchema = {
  ...defaultSchema,
  // Inline images (`data:`) are only ever loaded as images; they cannot run code there.
  protocols: {
    ...defaultSchema.protocols,
    action: ["http", "https"],
    src: [...(defaultSchema.protocols?.src ?? []), "data"],
  },
  // A `<style>` would restyle the whole app; drop it with its text rather than unwrapping it.
  strip: [...(defaultSchema.strip ?? []), "style"],
  tagNames: [...(defaultSchema.tagNames ?? []), "mark", "nav"],
  attributes: {
    ...defaultSchema.attributes,
    code: [["className", /^language-./, "math-inline", "math-display"]],
    nav: [["className", "toc"]],
  },
};

export interface SectionLines {
  /** One-based lines. The end is exclusive. */
  from: number;
  to: number;
}

/** Leave reference definitions available even when they are outside the selected section. */
const selectLines: Plugin<[SectionLines], MarkdownRoot> =
  ({ from, to }) =>
  (tree) => {
    function keep(node: Nodes): boolean {
      if (node.type === "definition" || node.type === "footnoteDefinition") return true;
      if (node.position && node.position.start.line >= from && node.position.end.line < to)
        return true;
      if (!("children" in node)) return false;
      // A blockquote or list can straddle either section boundary.
      const parent: Parent = node;
      parent.children = parent.children.filter(keep);
      return parent.children.length > 0;
    }
    tree.children = tree.children.filter(keep);
  };

/** Compact bitmask capturing every dialect switch that affects HTML rendering. */
function dialectKey(dialect: Dialect): number {
  return (
    (dialect.gfm ? 1 : 0) |
    (dialect.math ? 2 : 0) |
    (dialect.frontMatter ? 4 : 0) |
    (dialect.extended.toc ? 8 : 0) |
    (dialect.extended.highlight ? 16 : 0) |
    (dialect.extended.superscript ? 32 : 0) |
    (dialect.extended.subscript ? 64 : 0)
  );
}

type HastProcessor = Processor<MarkdownRoot, MarkdownRoot, Root, undefined, undefined>;
const processorCache = new Map<number, HastProcessor>();

const katexPlugins: PluggableList = [[rehypeKatex, { throwOnError: false, strict: "ignore" }]];

function buildHastProcessor(
  dialect: Dialect,
  mode: "app" | "export",
  useRaw: boolean,
  useKatex: boolean,
  select?: SectionLines,
): HastProcessor {
  const clean = mode === "app" ? cleanForApp : [withoutScripts];
  const p = unified()
    .use(remarkParse)
    .use(syntaxPlugins(dialect))
    .use(select ? [[selectLines, select]] : [])
    // HTML in the document is kept (and cleaned below); ids get their prefix from the cleaning.
    .use(remarkRehype, { allowDangerousHtml: true, clobberPrefix: "" });
  if (useRaw) p.use(rehypeRaw);
  p.use(clean);
  // A malformed formula is rendered as a KaTeX error message; the export never fails on it.
  if (useKatex) p.use(katexPlugins);
  return p.freeze() as unknown as HastProcessor;
}

function getHastProcessor(
  dialect: Dialect,
  mode: "app" | "export",
  useRaw: boolean,
  useKatex: boolean,
): HastProcessor {
  const key =
    (dialectKey(dialect) << 3) | (mode === "app" ? 4 : 0) | (useRaw ? 2 : 0) | (useKatex ? 1 : 0);
  let cached = processorCache.get(key);
  if (!cached) {
    cached = buildHastProcessor(dialect, mode, useRaw, useKatex);
    processorCache.set(key, cached);
  }
  return cached;
}

/**
 * Render Markdown directly to a cleaned HAST tree. Reuses frozen unified()
 * pipelines and skips parse5 (`rehypeRaw`) / KaTeX when the source has no
 * `<` / `$` characters.
 */
export function renderHast(
  markdown: string,
  dialect: Dialect,
  mode: "app" | "export",
  lines?: SectionLines,
): Root {
  const useRaw = markdown.includes("<");
  const useKatex = dialect.math && markdown.includes("$");
  const processor = lines
    ? buildHastProcessor(dialect, mode, useRaw, useKatex, lines)
    : getHastProcessor(dialect, mode, useRaw, useKatex);
  return processor.runSync(processor.parse(markdown));
}

/**
 * Render Markdown to an HTML fragment that is safe to put into the app's DOM,
 * recognising exactly the syntax enabled in `dialect`. HTML written in the
 * document is kept as far as it is harmless (see `appSchema`).
 */
export function renderHtml(markdown: string, dialect: Dialect, lines?: SectionLines): string {
  return toHtml(renderHast(markdown, dialect, "app", lines));
}

/**
 * Render Markdown to the HTML fragment of an exported document. HTML written
 * in the document is kept as written, except what would run code when the
 * file is opened: `<script>` elements, `on…` event handler attributes and
 * `javascript:` URLs are removed.
 */
export function renderExportHtml(markdown: string, dialect: Dialect): string {
  return toHtml(renderHast(markdown, dialect, "export"));
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Sanitation prefixed every id; point the document's own `#fragment` links at the prefixed ids. */
const linkPrefixedIds: Plugin<[], Root> = () => (tree) => {
  const prefix = defaultSchema.clobberPrefix ?? "";
  const ids = new Set<string>();
  const hashLinks: Element[] = [];
  visit(tree, "element", (node) => {
    if (typeof node.properties.id === "string") ids.add(node.properties.id);
    const href = node.properties.href;
    if (typeof href === "string" && href.startsWith("#")) hashLinks.push(node);
  });
  for (const node of hashLinks) {
    const href = node.properties.href as string;
    const id = safeDecodeURIComponent(href.slice(1));
    if (!ids.has(id) && ids.has(prefix + id)) node.properties.href = `#${prefix}${id}`;
  }
};

const cleanForApp: PluggableList = [[rehypeSanitize, appSchema], linkPrefixedIds];

const urlProperties = new Set([
  "href",
  "src",
  "data",
  "action",
  "formAction",
  "xLinkHref",
  "poster",
  "cite",
]);

function withoutControlCharacters(text: string): string {
  let out = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) <= 0x20) {
      if (i > start) out += text.slice(start, i);
      start = i + 1;
    }
  }
  return start === 0 ? text : out + text.slice(start);
}

function isDangerousUrl(value: unknown, tagName: string): boolean {
  // Browsers ignore control characters and spaces in a scheme (`java\tscript:`).
  const clean = withoutControlCharacters(String(value));
  if (/^(?:javascript|vbscript):/i.test(clean)) return true;
  // Data URLs on `<img>` cannot run scripts, but on `<iframe>`/`<object>`/`<a>`/`<embed>` they can.
  return tagName !== "img" && /^data:/i.test(clean);
}

function isScriptMetaRefresh(node: Element): boolean {
  if (node.tagName !== "meta") return false;
  const equiv = String(node.properties.httpEquiv ?? "")
    .trim()
    .toLowerCase();
  if (equiv !== "refresh") return false;
  const content = String(node.properties.content ?? "");
  const match = /url\s*=\s*['"]?([^'";]+)/i.exec(content);
  return match ? isDangerousUrl(match[1], "meta") : false;
}

const withoutScripts: Plugin<[], Root> = () => (tree) => {
  visit(tree, "element", (node: Element, index, parent) => {
    if ((node.tagName === "script" || isScriptMetaRefresh(node)) && parent && index !== undefined) {
      parent.children.splice(index, 1);
      return [SKIP, index];
    }
    for (const [key, value] of Object.entries(node.properties)) {
      const lower = key.toLowerCase();
      const isHandler = lower.startsWith("on");
      const isSrcdoc = lower === "srcdoc";
      const isScriptUrl = urlProperties.has(key) && isDangerousUrl(value, node.tagName);
      if (isHandler || isSrcdoc || isScriptUrl) delete node.properties[key];
    }
    return undefined;
  });
};
