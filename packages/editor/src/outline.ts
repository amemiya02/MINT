import type { Text } from "@codemirror/state";
import { Tree } from "@lezer/common";
import { headingLevel } from "./live-preview/headings.ts";
import { urlOwners } from "./live-preview/inline-spans.ts";

/** One heading of the {@link MintEditor.getOutline outline}. */
export interface OutlineHeading {
  /** 1–6. */
  readonly level: number;
  /** The heading's text as rendered: Markdown markers removed, whitespace collapsed. */
  readonly text: string;
  /** Where the heading starts, in `getText()` offsets. */
  readonly from: number;
}

/** Blocks that hold headings; every other block is skipped without looking inside. */
const containers = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

/**
 * The text of each heading, by its syntax node. An incremental parse reuses the
 * nodes of unchanged blocks, so an edit only reads the headings it touched.
 */
const texts = new WeakMap<Tree, string>();

/** Headings of the parsed part of the document, in order, positions in editor (not file) offsets. */
export function headingsIn(tree: Tree, doc: Text): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  const visit = (node: Tree, from: number) => {
    const level = headingLevel(node.type.name);
    if (level) {
      let text = texts.get(node);
      if (text === undefined) {
        text = headingText(doc.sliceString(from, from + node.length), node);
        texts.set(node, text);
      }
      headings.push({ level, text, from });
    } else if (node.type.isAnonymous || containers.has(node.type.name)) {
      node.children.forEach((child, i) => {
        if (child instanceof Tree) visit(child, from + (node.positions[i] as number));
      });
    }
  };
  visit(tree, 0);
  return headings;
}

/** `source` is the Markdown of the `heading` node. */
function headingText(source: string, heading: Tree): string {
  const marks = heading.topNode.getChildren("HeaderMark");
  let pos = 0;
  let to = source.length;
  if (heading.type.name.startsWith("ATX")) {
    const [open, close] = marks;
    if (open) pos = open.to;
    if (close && close.from > pos) to = close.from;
  } else {
    const underline = marks[marks.length - 1];
    if (underline) to = source.lastIndexOf("\n", underline.from) + 1;
  }

  // Drop markers and link destinations, keep what live preview shows.
  let text = "";
  heading.iterate({
    from: pos,
    to,
    enter(node) {
      const { name } = node;
      const hidden =
        name.endsWith("Mark") ||
        name === "LinkTitle" ||
        name === "LinkLabel" ||
        (name === "URL" && urlOwners.has(node.node.parent?.name ?? ""));
      if (!hidden) return;
      if (node.from > pos) text += source.slice(pos, node.from);
      pos = Math.max(pos, Math.min(to, node.to));
      return false;
    },
  });
  return (text + source.slice(pos, to)).replace(/\s+/g, " ").trim();
}

/** Whether both outlines read the same: positions may differ. */
export function sameOutline(a: readonly OutlineHeading[], b: readonly OutlineHeading[]): boolean {
  return (
    a.length === b.length && a.every((h, i) => h.level === b[i]?.level && h.text === b[i]?.text)
  );
}
