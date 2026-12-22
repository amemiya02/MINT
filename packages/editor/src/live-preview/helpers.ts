// biome-ignore lint/style/noRestrictedImports: runs on a click or a command, up to one position, within the budget its caller gives.
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

/** Bounded LRU cache using Map insertion order: evicts only the oldest entry on overflow. */
export function boundedCache<K, V>(limit: number, compute: (key: K) => V): (key: K) => V {
  const cache = new Map<K, V>();
  return (key: K) => {
    let value = cache.get(key);
    if (value !== undefined) {
      cache.delete(key);
      cache.set(key, value);
      return value;
    }
    value = compute(key);
    if (cache.size >= limit) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, value);
    return value;
  };
}

/**
 * Walk upward from `pos` (checking right side then left side) to find the first
 * syntax-tree ancestor for which `match` returns a non-nullish value.
 */
export function findAncestor<T>(
  state: EditorState,
  pos: number,
  match: (node: SyntaxNode) => T | null | undefined,
  ensureBudgetMs = 0,
): T | null {
  const tree =
    (ensureBudgetMs > 0 ? ensureSyntaxTree(state, pos, ensureBudgetMs) : null) ?? syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      const found = match(node);
      if (found != null) return found;
    }
  }
  return null;
}

/**
 * Attach a primary-button `mousedown` listener that moves the editor cursor into
 * a rendered widget's source (revealing it) and focuses the editor.
 */
export function revealOnClick(
  dom: HTMLElement,
  view: EditorView,
  options: {
    readonly anchor?: number;
    readonly offset?: number;
    readonly ignoreModifiers?: boolean;
    readonly scrollIntoView?: boolean;
  } = {},
) {
  const {
    anchor: fixedAnchor,
    offset = 0,
    ignoreModifiers = false,
    scrollIntoView = true,
  } = options;
  dom.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    if (ignoreModifiers && (event.shiftKey || event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    const anchor = fixedAnchor ?? view.posAtDOM(dom) + offset;
    view.dispatch({ selection: { anchor }, scrollIntoView });
    view.focus();
  });
}

/** Strip optional `<...>` around a Markdown link/image destination and safely percent-decode. */
export function unwrapDestination(raw: string): string {
  return raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : raw;
}

export function safeDecode(value: string, fn: (s: string) => string = decodeURIComponent): string {
  try {
    return fn(value);
  } catch {
    return value;
  }
}

const highSurrogate = /[\uD800-\uDBFF]/;

/**
 * Find the minimal differing middle slice between `before` and `after`, never
 * splitting a UTF-16 surrogate pair.
 */
export function minimalDiff(
  before: string,
  after: string,
): {
  readonly start: number;
  readonly endBefore: number;
  readonly endAfter: number;
} {
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (start > 0 && highSurrogate.test(before[start - 1] ?? "")) start--;
  let end = 0;
  while (
    end < max - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) {
    end++;
  }
  if (end > 0 && highSurrogate.test(before[before.length - end - 1] ?? "")) end--;
  return { start, endBefore: before.length - end, endAfter: after.length - end };
}
