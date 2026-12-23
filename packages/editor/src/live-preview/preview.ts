import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { type SyntaxNode, Tree } from "@lezer/common";

/**
 * Live preview: the document stays the Markdown source, and syntax nodes are
 * rendered in place with CodeMirror decorations. Rendering never changes the
 * text, so source fidelity holds by construction.
 *
 * Each kind of syntax is rendered by a {@link PreviewRenderer}, registered
 * with {@link previewRenderer}. The engine walks the syntax tree, calls the
 * renderer for every node it claims, and tells it whether the selection
 * touches that node (span reveal). Inline renderers run over the visible
 * part of the document only; block renderers (block widgets) run over the
 * document from state and update incrementally on dirty/selection-touched
 * top-level blocks so typing and cursor movement stay O(1) on large documents.
 */
export interface PreviewRenderer {
  /** Syntax node names (Lezer Markdown) this renderer draws. */
  readonly nodes: readonly string[];
  /**
   * `inline` (the default): decorations stay within a line; rendered for the
   * viewport only. `block`: may replace whole blocks or add block widgets;
   * rendered from state.
   */
  readonly scope?: "inline" | "block";
  /**
   * Whether this renderer draws `node` (default: every node named in
   * `nodes`). When several renderers claim a node, the first one in facet
   * order (highest precedence first) that matches draws it, in its own
   * scope; the others leave it alone. This lets a specific renderer (a
   * Mermaid diagram) take over some nodes of a generic one (code blocks).
   */
  matches?(node: SyntaxNode, state: EditorState): boolean;
  /**
   * Add decorations for one node. Return `false` to skip the node's
   * descendants (for example when the whole block is replaced by a widget).
   */
  render(node: SyntaxNode, context: PreviewContext): boolean | undefined;
}

export interface PreviewContext {
  readonly state: EditorState;
  /** Whether any selection range touches `from`–`to`, boundaries included: the span should be revealed. */
  touchesSelection(from: number, to: number): boolean;
  /** Whether any selection range touches a line of `from`–`to`: the block should be revealed. */
  touchesSelectedLines(from: number, to: number): boolean;
  /** Add a decoration. Empty ranges are ignored unless the decoration carries a widget. */
  add(from: number, to: number, decoration: Decoration): void;
  /** Add a line decoration (`Decoration.line`) to the line containing `pos`. */
  line(pos: number, decoration: Decoration): void;
  /**
   * Hide `from`–`to` (a Markdown marker) without changing the text. Line
   * breaks inside the range stay visible: only the text on each line is hidden.
   */
  hide(from: number, to: number): void;
}

/** Register a renderer with live preview. */
export const previewRenderer = Facet.define<PreviewRenderer>();

const hidden = Decoration.replace({});

interface RendererIndex {
  readonly byNode: Map<string, PreviewRenderer[]>;
  readonly hasInline: boolean;
  readonly hasBlock: boolean;
}

const indexCache = new WeakMap<readonly PreviewRenderer[], RendererIndex>();

function getRendererIndex(renderers: readonly PreviewRenderer[]): RendererIndex {
  let cached = indexCache.get(renderers);
  if (!cached) {
    const byNode = new Map<string, PreviewRenderer[]>();
    let hasInline = false;
    let hasBlock = false;
    for (const renderer of renderers) {
      if ((renderer.scope ?? "inline") === "block") hasBlock = true;
      else hasInline = true;
      for (const name of renderer.nodes) {
        const list = byNode.get(name);
        if (list) list.push(renderer);
        else byNode.set(name, [renderer]);
      }
    }
    cached = { byNode, hasInline, hasBlock };
    indexCache.set(renderers, cached);
  }
  return cached;
}

interface Span {
  from: number;
  to: number;
}

function selectedLineSpans(state: EditorState): Span[] {
  const spans: Span[] = [];
  for (const r of state.selection.ranges) {
    spans.push({ from: state.doc.lineAt(r.from).from, to: state.doc.lineAt(r.to).to });
  }
  return spans;
}

function buildRanges(
  state: EditorState,
  scope: "inline" | "block",
  ranges: readonly Span[],
  restrictToRanges = false,
): Range<Decoration>[] {
  const index = getRendererIndex(state.facet(previewRenderer));
  if (scope === "inline" ? !index.hasInline : !index.hasBlock) {
    return [];
  }
  const { byNode } = index;
  const decorations: Range<Decoration>[] = [];
  const selection = state.selection.ranges;
  const selLines = scope === "block" ? selectedLineSpans(state) : null;

  const context: PreviewContext = {
    state,
    touchesSelection: (from, to) => selection.some((r) => r.from <= to && r.to >= from),
    touchesSelectedLines(from, to) {
      if (selLines) return selLines.some((r) => r.from <= to && r.to >= from);
      const start = state.doc.lineAt(from).from;
      const end = state.doc.lineAt(to).to;
      return selection.some((r) => r.from <= end && r.to >= start);
    },
    add(from, to, decoration) {
      if (to > from || decoration.spec.widget) decorations.push(decoration.range(from, to));
    },
    line(pos, decoration) {
      const start = state.doc.lineAt(pos).from;
      decorations.push(decoration.range(start, start));
    },
    hide(from, to) {
      for (let pos = from; pos < to; ) {
        const line = state.doc.lineAt(pos);
        const end = Math.min(to, line.to);
        if (end > pos) decorations.push(hidden.range(pos, end));
        pos = line.to + 1;
      }
    },
  };

  const tree = syntaxTree(state);
  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter(ref) {
        if (restrictToRanges && ref.name !== "Document" && (ref.from < from || ref.to > to)) {
          return false;
        }
        const candidates = byNode.get(ref.name);
        if (!candidates) return;
        const node = ref.node;
        const renderer = candidates.find((r) => r.matches?.(node, state) ?? true);
        if (!renderer || (renderer.scope ?? "inline") !== scope) return;
        return renderer.render(node, context) !== false;
      },
    });
  }
  return decorations;
}

function build(
  state: EditorState,
  scope: "inline" | "block",
  ranges: readonly Span[],
): DecorationSet {
  const decorations = buildRanges(state, scope, ranges);
  return decorations.length === 0 ? Decoration.none : Decoration.set(decorations, true);
}

/** Outermost non-Document ancestor containing `pos` on side `side`, if any. */
function topBlockAt(tree: Tree, pos: number, side: -1 | 1): Span | null {
  let top: SyntaxNode | null = null;
  for (
    let n: SyntaxNode | null = tree.resolveInner(pos, side);
    n && n.name !== "Document";
    n = n.parent
  ) {
    top = n;
  }
  return top ? { from: top.from, to: top.to } : null;
}

/** Expand `[from, to]` to cover enclosing top-level blocks aligned to full lines. */
function expandToTopBlocks(state: EditorState, tree: Tree, from: number, to: number): Span {
  let lo = Math.max(0, Math.min(from, state.doc.length));
  let hi = Math.max(lo, Math.min(to, state.doc.length));
  for (const pos of [lo, hi]) {
    for (const side of [-1, 1] as const) {
      const top = topBlockAt(tree, pos, side);
      if (top) {
        if (top.from < lo) lo = top.from;
        if (top.to > hi) hi = top.to;
      }
    }
  }
  return { from: state.doc.lineAt(lo).from, to: state.doc.lineAt(hi).to };
}

function mergeSpans(spans: Span[]): Span[] {
  if (spans.length <= 1) return spans;
  spans.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Span[] = [spans[0] as Span];
  for (let i = 1; i < spans.length; i++) {
    const cur = spans[i] as Span;
    const prev = merged[merged.length - 1] as Span;
    if (cur.from <= prev.to) {
      if (cur.to > prev.to) prev.to = cur.to;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function overlapsAny(spans: readonly Span[], from: number, to: number): boolean {
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i] as Span;
    if (from <= s.to && to >= s.from) return true;
  }
  return false;
}

function hasDecorationInSpans(set: DecorationSet, spans: readonly Span[]): boolean {
  let found = false;
  for (const s of spans) {
    set.between(s.from, s.to, () => {
      found = true;
      return false;
    });
    if (found) return true;
  }
  return false;
}

function needsRebuild(update: ViewUpdate | Transaction, startState: EditorState): boolean {
  const state = update.state;
  return (
    update.docChanged ||
    !state.selection.eq(startState.selection) ||
    syntaxTree(state) !== syntaxTree(startState) ||
    state.facet(previewRenderer) !== startState.facet(previewRenderer)
  );
}

function dirtySpansForUpdate(
  startState: EditorState,
  state: EditorState,
  changes: Transaction["changes"],
  docChanged: boolean,
): Span[] {
  const oldTree = syntaxTree(startState);
  const newTree = syntaxTree(state);
  const rawDirty: Span[] = [];
  for (const r of startState.selection.ranges) {
    const oldLineFrom = startState.doc.lineAt(r.from).from;
    const oldLineTo = startState.doc.lineAt(r.to).to;
    const mFrom = changes.mapPos(oldLineFrom, -1);
    const mTo = changes.mapPos(oldLineTo, 1);
    rawDirty.push(expandToTopBlocks(state, newTree, mFrom, mTo));
  }
  for (const r of state.selection.ranges) {
    rawDirty.push(expandToTopBlocks(state, newTree, r.from, r.to));
  }
  if (docChanged) {
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      const oldSpan = expandToTopBlocks(
        startState,
        oldTree,
        Math.max(0, fromA - 1),
        Math.min(startState.doc.length, toA + 1),
      );
      const mappedFrom = changes.mapPos(oldSpan.from, -1);
      const mappedTo = changes.mapPos(oldSpan.to, 1);
      rawDirty.push(
        expandToTopBlocks(
          state,
          newTree,
          Math.min(mappedFrom, Math.max(0, fromB - 1)),
          Math.max(mappedTo, Math.min(state.doc.length, toB + 1)),
        ),
      );
    });
    const mappedOldLen = changes.mapPos(Math.min(oldTree.length, startState.doc.length), -1);
    if (newTree.length > mappedOldLen) {
      rawDirty.push(expandToTopBlocks(state, newTree, mappedOldLen, newTree.length));
    }
  }
  return mergeSpans(rawDirty);
}

/** The top-level blocks of `tree` by position. Lezer keeps long lists of them in nested groups. */
function topBlocks(tree: Tree): Map<number, Tree> {
  const blocks = new Map<number, Tree>();
  const visit = (group: Tree, start: number) => {
    group.children.forEach((child, i) => {
      if (!(child instanceof Tree)) return;
      const from = start + (group.positions[i] as number);
      if (child.type.isAnonymous) visit(child, from);
      else blocks.set(from, child);
    });
  };
  visit(tree, 0);
  return blocks;
}

/**
 * The blocks a parse without an edit has added or read differently. Every other
 * block is the same `Tree` object in the same place, and so are its decorations.
 */
function reparsedSpans(oldTree: Tree, newTree: Tree, doc: Text): Span[] {
  const spans: Span[] = [];
  const before = topBlocks(oldTree);
  const after = topBlocks(newTree);
  const compare = (blocks: Map<number, Tree>, others: Map<number, Tree>) => {
    // Neighbours form one span: after a long parse there are thousands of them.
    let span: { from: number; to: number } | null = null;
    for (const [from, block] of blocks) {
      if (others.get(from) === block) {
        span = null;
        continue;
      }
      const to = doc.lineAt(Math.min(from + block.length, doc.length)).to;
      if (span) span.to = to;
      else {
        span = { from: doc.lineAt(from).from, to };
        spans.push(span);
      }
    }
  };
  compare(after, before);
  compare(before, after);
  return spans;
}

const inlinePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    stale = false;
    constructor(view: EditorView) {
      this.decorations = build(view.state, "inline", view.visibleRanges);
    }
    update(update: ViewUpdate) {
      // Never touch decorations under an IME composition: rebuilding them can
      // cancel it. They are rebuilt by the first update after it ends.
      if (update.view.composing) {
        this.decorations = this.decorations.map(update.changes);
        this.stale ||= update.docChanged || update.selectionSet;
        return;
      }
      const startState = update.startState;
      const state = update.state;
      if (
        this.stale ||
        update.viewportChanged ||
        state.facet(previewRenderer) !== startState.facet(previewRenderer) ||
        (!update.docChanged && syntaxTree(state) !== syntaxTree(startState))
      ) {
        this.stale = false;
        this.decorations = build(state, "inline", update.view.visibleRanges);
        return;
      }
      if (!needsRebuild(update, startState)) return;

      // Incremental dirty-block update for inline decorations (clipped to visible ranges).
      const dirty = dirtySpansForUpdate(startState, state, update.changes, update.docChanged);
      const visible = update.view.visibleRanges;
      const clipped: Span[] = [];
      for (const d of dirty) {
        for (const v of visible) {
          const from = Math.max(d.from, v.from);
          const to = Math.min(d.to, v.to);
          if (from <= to) clipped.push({ from, to });
        }
      }
      const base = update.docChanged ? this.decorations.map(update.changes) : this.decorations;
      if (clipped.length === 0) {
        this.decorations = base;
        return;
      }
      const added = buildRanges(state, "inline", clipped, true);
      const hadOld = hasDecorationInSpans(base, clipped);
      if (!hadOld && added.length === 0) {
        this.decorations = base;
        return;
      }
      this.decorations = base.update({
        filter: hadOld ? (from, to) => !overlapsAny(clipped, from, to) : undefined,
        add: added,
        sort: true,
      });
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    eventObservers: {
      // CodeMirror does not always update the view when a composition ends (e.g. when the
      // input method's last change was already read). Ask for an update so stale markers go.
      compositionend(_event, view) {
        setTimeout(() => {
          if (this.stale && !view.composing) view.dispatch({});
        });
      },
    },
  },
);

const blockPreview = StateField.define<DecorationSet>({
  create: (state) => build(state, "block", [{ from: 0, to: state.doc.length }]),
  update(prev, tr) {
    if (!needsRebuild(tr, tr.startState)) return prev;
    const { state, startState } = tr;
    if (state.facet(previewRenderer) !== startState.facet(previewRenderer)) {
      return build(state, "block", [{ from: 0, to: state.doc.length }]);
    }

    let dirty = dirtySpansForUpdate(startState, state, tr.changes, tr.docChanged);
    if (!tr.docChanged && syntaxTree(state) !== syntaxTree(startState)) {
      const reparsed = reparsedSpans(syntaxTree(startState), syntaxTree(state), state.doc);
      dirty = mergeSpans([...dirty, ...reparsed]);
    }
    const base = prev.map(tr.changes);
    const added = buildRanges(state, "block", dirty, true);
    const hadOld = hasDecorationInSpans(base, dirty);
    // Fast path: selection moved within plain prose with no block widgets old or new.
    if (!hadOld && added.length === 0) return base;
    return base.update({
      filter: hadOld ? (from, to) => !overlapsAny(dirty, from, to) : undefined,
      add: added,
      sort: true,
    });
  },
  provide: (field) => EditorView.decorations.from(field),
});

const previewTheme = EditorView.baseTheme({
  ".cm-mint-strong": { fontWeight: "bold" },
  ".cm-mint-emphasis": { fontStyle: "italic" },
  ".cm-mint-strikethrough": { textDecoration: "line-through", opacity: "0.75" },
  ".cm-mint-code": {
    fontFamily: "var(--mint-font-code, monospace)",
    fontSize: "0.9em",
    backgroundColor: "var(--mint-code-bg, rgba(127, 127, 127, 0.15))",
    padding: "0.08em 0.36em",
    borderRadius: "4px",
    boxShadow: "inset 0 0 0 1px var(--mint-line, rgba(127, 127, 127, 0.14))",
  },
  ".cm-mint-link": {
    color: "var(--mint-link, #5b36c2)",
    textDecoration: "underline",
    textDecorationColor: "color-mix(in srgb, var(--mint-link, #5b36c2) 45%, transparent)",
    textDecorationThickness: "1px",
    textUnderlineOffset: "3px",
  },
  ".cm-mint-superscript": { verticalAlign: "super", fontSize: "0.8em" },
  ".cm-mint-subscript": { verticalAlign: "sub", fontSize: "0.8em" },
  ".cm-mint-highlight": {
    backgroundColor: "var(--mint-highlight-bg, rgba(255, 213, 0, 0.35))",
    padding: "0.04em 0.2em",
    borderRadius: "3px",
  },
  ".cm-mint-marker": { color: "var(--mint-marker, #8a9099)" },
});

/** The live preview engine. Renderers are registered separately with {@link previewRenderer}. */
export function livePreview(): Extension {
  return [inlinePreview, blockPreview, previewTheme];
}
