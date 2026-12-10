import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";
import { type MarkdownParser, parser } from "@lezer/markdown";
import { defaultDialect } from "@mint/markdown";
import { dialectParserExtensions, type EditorDialect } from "./dialect.ts";
import { findAncestor, safeDecode, unwrapDestination } from "./live-preview/helpers.ts";
import { linkClass, urlOwners } from "./live-preview/inline-spans.ts";

/** Where a link the user activated points. */
export type LinkTarget =
  /** A URL with a scheme (`https:`, `mailto:`, ...): open it in the browser. */
  | { readonly kind: "external"; readonly url: string }
  /**
   * A local Markdown document, as written in the link (percent-decoded, without
   * query or fragment in the path). An empty path refers to the current
   * document. The host resolves relative paths and the decoded heading fragment.
   */
  | {
      readonly kind: "document";
      readonly path: string;
      readonly fragment?: string;
      readonly wikilink?: true;
    };

export type DocumentLink = Extract<LinkTarget, { kind: "document" }>;

/** The link target at `pos`, if `pos` is inside a link MINT can open. */
export function linkAt(state: EditorState, pos: number): LinkTarget | null {
  let found: LinkTarget | null | undefined;
  findAncestor(state, pos, (node) => {
    if (node.name === "Wikilink") {
      const target = node.getChild("WikilinkTarget");
      found = target ? wikilinkTarget(state.sliceDoc(target.from, target.to)) : null;
      return true;
    }
    const href = hrefOf(state, node);
    if (href !== undefined) {
      found = href === null ? null : classify(href);
      return true;
    }
    return null;
  });
  return found ?? null;
}

/** The raw destination of a link node; `undefined` if `node` is not a link. */
function hrefOf(state: EditorState, node: SyntaxNode): string | null | undefined {
  const text = (n: SyntaxNode) => state.sliceDoc(n.from, n.to);
  switch (node.name) {
    case "Link": {
      const slice = (from: number, to: number) => state.sliceDoc(from, to);
      const destination = destinationOf(node, slice, () => definitions(syntaxTree(state), slice));
      return destination ? text(destination) : null;
    }
    case "Autolink": {
      const url = node.getChild("URL");
      if (!url) return null;
      const href = text(url);
      return /^[^\s@:/]+@/.test(href) ? `mailto:${href}` : href;
    }
    case "URL": {
      // URLs inside links, images and definitions belong to their parent node.
      if (urlOwners.has(node.parent?.name ?? "")) return undefined;
      const href = text(node);
      if (/^www\./i.test(href)) return `http://${href}`;
      return /^[^\s@:/]+@/.test(href) ? `mailto:${href}` : href;
    }
    default:
      return undefined;
  }
}

function wikilinkTarget(destination: string): DocumentLink {
  const hash = destination.indexOf("#");
  const path = (hash < 0 ? destination : destination.slice(0, hash)).trim();
  const fragment = hash < 0 ? undefined : destination.slice(hash + 1).trim();
  return { kind: "document", wikilink: true, path, fragment };
}

type Slice = (from: number, to: number) => string;

const normalizeLabel = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

function definitions(tree: Tree, slice: Slice) {
  const urls = new Map<string, SyntaxNode>();
  tree.iterate({
    enter(ref) {
      if (ref.name !== "LinkReference") return;
      const label = ref.node.getChild("LinkLabel");
      const url = ref.node.getChild("URL");
      if (label && url) {
        const name = normalizeLabel(slice(label.from + 1, label.to - 1));
        if (!urls.has(name)) urls.set(name, url);
      }
      return false;
    },
  });
  return urls;
}

function destinationOf(node: SyntaxNode, slice: Slice, lookup: () => Map<string, SyntaxNode>) {
  const url = node.getChild("URL");
  if (url) return url;
  const label = node.getChild("LinkLabel");
  const [start, end] = node.getChildren("LinkMark");
  const name =
    label && label.to - label.from > 2
      ? slice(label.from + 1, label.to - 1)
      : start && end
        ? slice(start.to, end.from)
        : "";
  return lookup().get(normalizeLabel(name));
}

const parserCache = new Map<number, MarkdownParser>();
export function cachedMarkdownParser(dialect: EditorDialect): MarkdownParser {
  const key =
    (dialect.gfm ? 1 : 0) |
    (dialect.math ? 2 : 0) |
    (dialect.frontMatter ? 4 : 0) |
    (dialect.wikilinks ? 8 : 0) |
    (dialect.extended.toc ? 16 : 0) |
    (dialect.extended.highlight ? 32 : 0) |
    (dialect.extended.superscript ? 64 : 0) |
    (dialect.extended.subscript ? 128 : 0);
  let cached = parserCache.get(key);
  if (!cached) {
    cached = parser.configure(dialectParserExtensions(dialect));
    parserCache.set(key, cached);
  }
  return cached;
}

/** Offsets address the original source, including its BOM and line endings. A
 * reference-style occurrence's destination range belongs to its definition. */
export interface DocumentReference {
  readonly from: number;
  readonly to: number;
  readonly destinationFrom: number;
  readonly destinationTo: number;
  readonly target: Extract<LinkTarget, { kind: "document" }>;
  readonly line: number;
  readonly column: number;
  readonly context: string;
}

interface LineIndex {
  readonly normStarts: readonly number[];
  readonly origStarts: readonly number[];
}

function buildLineIndex(source: string, bom: number): LineIndex {
  const normStarts = [0];
  const origStarts = [bom];
  let normPos = 0;
  for (let i = bom; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    if (ch === 13 /* \r */) {
      if (source.charCodeAt(i + 1) === 10 /* \n */) i++;
      normPos++;
      normStarts.push(normPos);
      origStarts.push(i + 1);
    } else if (ch === 10 /* \n */) {
      normPos++;
      normStarts.push(normPos);
      origStarts.push(i + 1);
    } else {
      normPos++;
    }
  }
  return { normStarts, origStarts };
}

function lineIndexAt(starts: readonly number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if ((starts[mid] as number) <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function documentReferences(
  source: string,
  dialect: EditorDialect = defaultDialect,
): DocumentReference[] {
  if (!source.includes("[")) return [];
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  const hasCr = source.includes("\r");
  const text =
    bom === 0 && !hasCr ? source : (bom ? source.slice(1) : source).replace(/\r\n|\r/g, "\n");
  const tree = cachedMarkdownParser(dialect).parse(text);
  const slice = (from: number, to: number) => text.slice(from, to);
  let urls: Map<string, SyntaxNode> | undefined;
  const getUrls = () => {
    urls ??= definitions(tree, slice);
    return urls;
  };
  let lines: LineIndex | undefined;
  const ensureLines = () => {
    lines ??= buildLineIndex(source, bom);
    return lines;
  };
  const offset = (pos: number) => {
    const idx = ensureLines();
    const li = lineIndexAt(idx.normStarts, pos);
    return (idx.origStarts[li] as number) + (pos - (idx.normStarts[li] as number));
  };
  const references: DocumentReference[] = [];
  tree.iterate({
    enter(ref) {
      if (ref.name !== "Link" && ref.name !== "Wikilink") return;
      const wiki = ref.name === "Wikilink";
      const url = wiki
        ? ref.node.getChild("WikilinkTarget")
        : destinationOf(ref.node, slice, getUrls);
      if (!url) return;
      const destination = slice(url.from, url.to);
      const target = wiki ? wikilinkTarget(destination) : classify(destination);
      if (target?.kind !== "document") return;
      const idx = ensureLines();
      const li = lineIndexAt(idx.normStarts, ref.from);
      const lineStart = idx.normStarts[li] as number;
      const nextStart =
        li + 1 < idx.normStarts.length ? (idx.normStarts[li + 1] as number) - 1 : text.length;
      references.push({
        from: offset(ref.from),
        to: offset(ref.to),
        destinationFrom: offset(url.from),
        destinationTo: offset(url.to),
        target,
        line: li + 1,
        column: ref.from - lineStart + 1,
        context: text.slice(lineStart, nextStart),
      });
    },
  });
  return references;
}

/** The target of a link destination as written (`<...>` allowed), or `null` if MINT cannot open it. */
export function classify(rawHref: string): LinkTarget | null {
  const unwrapped = unwrapDestination(rawHref);
  // CommonMark backslash-escapes ASCII punctuation in link destinations; preserve Windows drive paths.
  const href = /^[a-z]:\\/i.test(unwrapped)
    ? unwrapped
    : unwrapped.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
  // A scheme has at least two characters, so `C:\notes\a.md` is a path.
  if (/^[a-z][a-z0-9+.-]+:/i.test(href)) return { kind: "external", url: href };
  const path = safeDecode(href.replace(/[?#].*$/s, ""));
  const hash = href.indexOf("#");
  const fragment = hash < 0 ? "" : safeDecode(href.slice(hash + 1));
  if (/\.(md|markdown)$/i.test(path) || (href.startsWith("#") && fragment)) {
    return fragment ? { kind: "document", path, fragment } : { kind: "document", path };
  }
  return null;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Whether a mouse event carries the modifier that opens links: ⌘ on macOS, Ctrl elsewhere. */
export function isOpenLinkClick(event: MouseEvent): boolean {
  return event.button === 0 && (isMac ? event.metaKey : event.ctrlKey);
}

/** Where opened links go: the host's `openLink`, if any. Widgets with links of their own use it too. */
export const linkOpener = Facet.define<
  (link: LinkTarget) => void,
  ((link: LinkTarget) => void) | null
>({ combine: (values) => values[0] ?? null });

/** Mod-click follows a link; Alt-click previews a local document without moving the selection. */
export function linkOpening(
  open?: (link: LinkTarget) => void,
  preview?: (link: DocumentLink) => void,
): Extension {
  return [
    open ? linkOpener.of(open) : [],
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!(event.target instanceof Element) || !view.contentDOM.contains(event.target))
          return false;
        const label = event.target.closest(`.${linkClass}`);
        const resolvePos = () =>
          label
            ? view.posAtDOM(label, 0)
            : view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (event.button === 0 && event.altKey && preview) {
          // Source mode has no label decoration; resolve the Markdown under the pointer.
          const pos = resolvePos();
          const link = pos === null ? null : linkAt(view.state, pos);
          if (link?.kind !== "document") return false;
          preview(link);
        } else {
          if (!open || !isOpenLinkClick(event)) return false;
          const pos = resolvePos();
          const link = pos === null ? null : linkAt(view.state, pos);
          if (!link) return false;
          open(link);
        }
        event.preventDefault();
        return true;
      },
    }),
  ];
}
