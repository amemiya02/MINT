import type { Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { type OutlineView, StructureWatch } from "../structure-watch.ts";
import { type PreviewRenderer, previewRenderer } from "./preview.ts";

/** Class of the rendered `[TOC]` block. */
const tocClass = "cm-mint-toc";

/** How a drawn table of contents stops following the headings. */
const unwatch = new WeakMap<HTMLElement, () => void>();

/**
 * The table of contents a `[TOC]` line stands for: one link per heading of
 * the document, indented by level. It follows the headings by itself, so an edit
 * elsewhere never redraws it, and lists the ones further down as soon as they are
 * parsed. Clicking a link moves the cursor to the heading.
 */
class TocWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const nav = document.createElement("nav");
    nav.className = tocClass;
    const structure = StructureWatch.of(view);
    const stop = structure.watchHeadings((headings) => {
      nav.replaceChildren(...headings.map((heading, index) => entry(view, heading, index)));
      view.requestMeasure();
    });
    unwatch.set(nav, stop);
    return nav;
  }

  override destroy(dom: HTMLElement): void {
    unwatch.get(dom)?.();
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function entry(
  view: EditorView,
  heading: OutlineView["headings"][number],
  index: number,
): HTMLElement {
  const link = document.createElement("a");
  link.className = `${tocClass}-entry`;
  link.dataset.level = String(heading.level);
  link.style.paddingInlineStart = `${heading.level - 1}em`;
  link.textContent = heading.text;
  link.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const anchor = StructureWatch.of(view).headingPosition(index);
    if (anchor !== undefined) view.dispatch({ selection: { anchor }, scrollIntoView: true });
    view.focus();
  });
  return link;
}

const widget = new TocWidget();
const renderer: PreviewRenderer = {
  nodes: ["TableOfContents"],
  scope: "block",
  render(node, cx) {
    if (cx.touchesSelectedLines(node.from, node.to)) return false;
    const line = cx.state.doc.lineAt(node.from);
    cx.add(line.from, line.to, Decoration.replace({ widget, block: true }));
    return false;
  },
};

const theme = EditorView.baseTheme({
  [`.${tocClass}`]: {
    display: "flex",
    flexDirection: "column",
    padding: "0.4em 0.8em",
    borderLeft: "3px solid var(--mint-border, #d0d7de)",
  },
  [`.${tocClass}-entry`]: {
    color: "var(--mint-link, #2f7d6d)",
    cursor: "pointer",
    textDecoration: "none",
  },
  [`.${tocClass}-entry:hover`]: { textDecoration: "underline" },
});

/**
 * `[TOC]` lines (extended syntax) rendered as a table of contents. Registered
 * whether or not the dialect enables it: without it there are no
 * `TableOfContents` nodes to render.
 */
export const tableOfContents: Extension = [previewRenderer.of(renderer), theme];
