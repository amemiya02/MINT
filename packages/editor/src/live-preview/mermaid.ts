import { type Extension, Prec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Mermaid } from "mermaid";
import { fencedCodePreview } from "./fenced-renderers.ts";
import { boundedCache } from "./helpers.ts";
import { previewRenderer } from "./preview.ts";

/**
 * Mermaid block widget: a ` ```mermaid ` code block is shown as the diagram
 * it describes, and as its source while the cursor is on one of its lines.
 * It takes precedence over the generic code block renderer for these blocks.
 *
 * Mermaid is large, so it is loaded on first use (a separate chunk), never on
 * the startup path.
 */

/** The result of rendering a diagram: its SVG, or the syntax error. */
type Diagram = { readonly svg: string } | { readonly error: string };

let library: Promise<Mermaid> | undefined;
let lastTheme: "dark" | "default" | undefined;

function currentMermaidTheme(): "dark" | "default" {
  return typeof document !== "undefined" && document.documentElement.dataset.appearance === "dark"
    ? "dark"
    : "default";
}

async function loadMermaid(theme: "dark" | "default"): Promise<Mermaid> {
  library ??= import("mermaid").then(({ default: mermaid }) => mermaid);
  const mermaid = await library;
  if (lastTheme !== theme) {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme });
    lastTheme = theme;
  }
  return mermaid;
}

let renders = 0;
async function renderDiagram(source: string, theme: "dark" | "default"): Promise<Diagram> {
  const id = `mint-mermaid-${++renders}`;
  try {
    const mermaid = await loadMermaid(theme);
    const { svg } = await mermaid.render(id, source);
    return { svg };
  } catch (error) {
    // On a syntax error Mermaid leaves its error graphic in the document.
    document.getElementById(`d${id}`)?.remove();
    document.getElementById(id)?.remove();
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Rendered diagrams by (theme, source), so unchanged diagrams are not rendered again. */
const diagramForKey = boundedCache<string, Promise<Diagram>>(64, (key) => {
  const sep = key.indexOf("\0");
  const theme = key.slice(0, sep) as "dark" | "default";
  return renderDiagram(key.slice(sep + 1), theme);
});

function diagramFor(source: string, theme: "dark" | "default" = currentMermaidTheme()) {
  return diagramForKey(`${theme}\0${source}`);
}

/**
 * Render a Mermaid diagram's source to SVG, as the Mermaid block widget shows
 * it (for exporting documents). Rejects with the syntax error.
 */
export async function renderMermaid(source: string): Promise<string> {
  const diagram = await diagramFor(source);
  if ("error" in diagram) throw new Error(diagram.error);
  return diagram.svg;
}

function show(dom: HTMLElement, diagram: Diagram) {
  if ("svg" in diagram) {
    dom.dataset.state = "rendered";
    dom.innerHTML = diagram.svg;
  } else {
    dom.dataset.state = "error";
    const message = document.createElement("div");
    message.className = "cm-mint-mermaid-error";
    message.setAttribute("role", "alert");
    message.textContent = `Mermaid: ${diagram.error}`;
    dom.replaceChildren(message);
  }
}

const renderer = fencedCodePreview(
  {
    language: "mermaid",
    render(source, view) {
      const dom = document.createElement("div");
      dom.className = "cm-mint-mermaid";
      dom.dataset.state = "loading";
      void diagramFor(source).then((diagram) => {
        show(dom, diagram);
        view.requestMeasure();
      });
      return dom;
    },
  },
  { estimatedHeight: 160 },
);

const theme = EditorView.baseTheme({
  ".cm-mint-mermaid": {
    display: "flex",
    justifyContent: "center",
    padding: "10px 0",
    cursor: "text",
  },
  ".cm-mint-mermaid[data-state=loading]": { minHeight: "80px" },
  ".cm-mint-mermaid svg": { maxWidth: "100%", height: "auto" },
  ".cm-mint-mermaid-error": {
    width: "100%",
    padding: "10px 14px",
    borderRadius: "6px",
    whiteSpace: "pre-wrap",
    fontFamily: "var(--mint-font-code, monospace)",
    fontSize: "0.85em",
    color: "var(--mint-error-fg, #b42318)",
    backgroundColor: "var(--mint-error-bg, rgba(180, 35, 24, 0.08))",
  },
});

/** Render ` ```mermaid ` code blocks as diagrams (dialect switch `mermaid`). */
export function mermaidDiagrams(): Extension {
  return [Prec.high(previewRenderer.of(renderer)), theme];
}
