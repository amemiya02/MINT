import { type Extension, Prec } from "@codemirror/state";
import { Decoration, type EditorView, WidgetType } from "@codemirror/view";
import { revealOnClick } from "./helpers.ts";
import { type PreviewRenderer, previewRenderer } from "./preview.ts";

/** A host-supplied preview of a top-level fenced code block. */
export interface CodeBlockRenderer {
  readonly language: string;
  render(source: string, view: EditorView): HTMLElement;
}

class FenceWidget extends WidgetType {
  constructor(
    readonly renderer: CodeBlockRenderer,
    readonly source: string,
    readonly height?: number,
  ) {
    super();
  }

  override eq(other: FenceWidget) {
    return this.renderer === other.renderer && this.source === other.source;
  }

  override get estimatedHeight(): number {
    return this.height ?? -1;
  }

  toDOM(view: EditorView) {
    const dom = this.renderer.render(this.source, view);
    revealOnClick(dom, view, { scrollIntoView: false });
    return dom;
  }
}

/** Shared block-scope renderer factory for top-level language-specific fenced blocks (Mermaid, plugins). */
export function fencedCodePreview(
  renderer: CodeBlockRenderer,
  options?: { readonly estimatedHeight?: number },
): PreviewRenderer {
  const language = renderer.language.toLowerCase();
  return {
    nodes: ["FencedCode"],
    scope: "block",
    matches(node, state) {
      const info = node.getChild("CodeInfo");
      return (
        !!info &&
        (state.sliceDoc(info.from, info.to).trim().split(/\s/)[0]?.toLowerCase() ?? "") ===
          language &&
        state.doc.lineAt(node.from).from === node.from &&
        state.doc.lineAt(node.to).to === node.to
      );
    },
    render(node, cx) {
      if (cx.touchesSelectedLines(node.from, node.to)) return;
      const source = node
        .getChildren("CodeText")
        .map(({ from, to }) => cx.state.sliceDoc(from, to))
        .join("");
      cx.add(
        node.from,
        node.to,
        Decoration.replace({
          widget: new FenceWidget(renderer, source, options?.estimatedHeight),
          block: true,
        }),
      );
      return false;
    },
  };
}

export function fencedRenderers(renderers: readonly CodeBlockRenderer[]): Extension {
  return renderers.map((renderer) => Prec.high(previewRenderer.of(fencedCodePreview(renderer))));
}
