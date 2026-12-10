import { SearchQuery } from "@codemirror/search";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

/**
 * Find and replace within the current document.
 *
 * Matching runs on the Markdown source, never on rendered text, so a match
 * inside markers that live preview hides (e.g. the `**` of a bold span) is
 * still found. Moving to a match selects its exact source range; the
 * selection is what makes span reveal show the hidden markers around it.
 */

/** What to look for. Options default to off. */
export interface FindQuery {
  readonly search: string;
  /** Replacement text. With `regexp`, `$&`, `$1`…`$99` and `$$` expand as in `String.prototype.replace`. */
  readonly replace?: string;
  readonly caseSensitive?: boolean;
  /** Only match whole words. */
  readonly wholeWord?: boolean;
  /** Treat `search` as a JavaScript regular expression. */
  readonly regexp?: boolean;
}

export interface FindStatus {
  /** Number of matches in the document. */
  readonly total: number;
  /** 1-based index of the match that is currently selected, or 0 if the selection is not a match. */
  readonly current: number;
  /** False when the query is empty or an invalid regular expression. */
  readonly valid: boolean;
}

/** Find commands, merged into the editor's named commands. */
export interface FindCommands {
  /** Set (or with `null`, clear) the find query. Matches get highlighted; the selection does not move. */
  setFindQuery: [query: FindQuery | null];
  /** Select the next match after the selection, wrapping around the end. */
  findNext: [];
  /** Select the previous match before the selection, wrapping around the start. */
  findPrevious: [];
  /** Replace the selected match and select the next one; if no match is selected, just select the next. */
  replaceNext: [];
  /** Replace every match in one change, undone as a single step. */
  replaceAll: [];
}

interface Match {
  readonly from: number;
  readonly to: number;
  readonly groups: RegExpExecArray | null;
}

interface FindState {
  readonly query: SearchQuery | null;
  readonly matches: readonly Match[];
}

const setQuery = StateEffect.define<SearchQuery | null>();

function collectMatches(state: EditorState, query: SearchQuery | null): readonly Match[] {
  if (!query?.valid) return [];
  const found: Match[] = [];
  const cursor = query.getCursor(state, 0, state.doc.length) as Iterator<{
    from: number;
    to: number;
    match?: RegExpExecArray;
  }>;
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    const { from, to, match } = next.value;
    if (from < to) found.push({ from, to, groups: match ?? null });
  }
  return found;
}

const queryField = StateField.define<FindState>({
  create: () => ({ query: null, matches: [] }),
  update(prev, tr) {
    let query = prev.query;
    let queryChanged = false;
    for (const effect of tr.effects) {
      if (effect.is(setQuery)) {
        query = effect.value;
        queryChanged = true;
      }
    }
    if (!queryChanged && !tr.docChanged) return prev;
    return { query, matches: collectMatches(tr.state, query) };
  },
});

const matchMark = Decoration.mark({ class: "mint-find-match" });
const currentMark = Decoration.mark({ class: "mint-find-match mint-find-match-current" });

/** At most this many matches are highlighted per viewport, keeping one-letter queries cheap. */
const MAX_HIGHLIGHTS = 5000;

/** First index in `matches` with `matches[i].to > pos` (or `matches.length`). */
function firstEndingAfter(matches: readonly Match[], pos: number): number {
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((matches[mid] as Match).to <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index in `matches` with `matches[i].from >= pos` (or `matches.length`). */
function firstStartingAt(matches: readonly Match[], pos: number): number {
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((matches[mid] as Match).from < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findExactMatchIndex(matches: readonly Match[], from: number, to: number): number {
  const idx = firstStartingAt(matches, from);
  const m = matches[idx];
  return m && m.from === from && m.to === to ? idx : -1;
}

function buildVisibleMatchDecorations(view: EditorView): DecorationSet {
  const { query, matches } = view.state.field(queryField);
  if (!query?.valid || matches.length === 0) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  const { from: selFrom, to: selTo } = view.state.selection.main;
  let count = 0;
  let lastTo = -1;
  for (const range of view.visibleRanges) {
    for (let i = firstEndingAfter(matches, range.from); i < matches.length; i++) {
      const m = matches[i] as Match;
      if (m.from > range.to) break;
      if (m.from < lastTo) continue;
      builder.add(m.from, m.to, m.from === selFrom && m.to === selTo ? currentMark : matchMark);
      lastTo = m.to;
      if (++count >= MAX_HIGHLIGHTS) return builder.finish();
    }
  }
  return builder.finish();
}

const findHighlights = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildVisibleMatchDecorations(view);
    }
    update(update: ViewUpdate) {
      const prevState = update.startState.field(queryField);
      const nextState = update.state.field(queryField);
      if (
        prevState !== nextState ||
        update.viewportChanged ||
        (nextState.matches.length > 0 && update.selectionSet)
      ) {
        this.decorations = buildVisibleMatchDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

// Created once: a theme per editor would add a new style module for every instance.
const findTheme = EditorView.baseTheme({
  ".mint-find-match": { backgroundColor: "var(--mint-find-match, #ffe58a80)" },
  ".mint-find-match-current": { backgroundColor: "var(--mint-find-current, #ffb84d)" },
});

export function findReplace(): Extension {
  return [queryField, findHighlights, findTheme];
}

function toSearchQuery(query: FindQuery): SearchQuery {
  return new SearchQuery({
    search: query.search,
    replace: query.replace ?? "",
    caseSensitive: query.caseSensitive ?? false,
    wholeWord: query.wholeWord ?? false,
    regexp: query.regexp ?? false,
    // What the user types is what is searched for: `\n` is two characters, not a line break.
    literal: true,
  });
}

function replacementFor(query: SearchQuery, match: Match): string {
  if (!query.regexp || !match.groups) return query.replace;
  const groups = match.groups;
  return query.replace.replace(/\$([$&]|\d\d?)/g, (whole, token: string) => {
    if (token === "$") return "$";
    if (token === "&") return groups[0];
    const n = Number(token);
    if (n > 0 && n < groups.length) return groups[n] ?? "";
    // "$12" with only one group means group 1 followed by "2".
    if (token.length === 2) {
      const first = Number(token[0]);
      if (first > 0 && first < groups.length) return (groups[first] ?? "") + token[1];
    }
    return whole;
  });
}

export function findStatus(state: EditorState): FindStatus {
  const found = state.field(queryField, false);
  if (!found?.query?.valid) return { total: 0, current: 0, valid: false };
  const { from, to } = state.selection.main;
  const index = findExactMatchIndex(found.matches, from, to);
  return { total: found.matches.length, current: index + 1, valid: true };
}

function select(view: EditorView, match: Match | undefined): boolean {
  if (!match) return false;
  view.dispatch({
    selection: EditorSelection.single(match.from, match.to),
    scrollIntoView: true,
    userEvent: "select.search",
  });
  return true;
}

export function findCommands(view: EditorView): {
  [C in keyof FindCommands]: (...args: FindCommands[C]) => boolean;
} {
  const current = () => {
    const found = view.state.field(queryField, false);
    return found?.query?.valid ? found : null;
  };
  const nextAfter = (matches: readonly Match[], after: number): Match | undefined => {
    const idx = firstStartingAt(matches, after);
    return matches[idx] ?? matches[0];
  };

  return {
    setFindQuery(query) {
      view.dispatch({ effects: setQuery.of(query ? toSearchQuery(query) : null) });
      return true;
    },
    findNext() {
      const found = current();
      if (!found || found.matches.length === 0) return false;
      const { from, to } = view.state.selection.main;
      // Step past a selected match; otherwise a match may start right at the cursor.
      let idx = firstStartingAt(found.matches, from === to ? from : to);
      if (from !== to) {
        while (idx < found.matches.length && (found.matches[idx] as Match).from <= from) idx++;
      }
      return select(view, found.matches[idx] ?? found.matches[0]);
    },
    findPrevious() {
      const found = current();
      if (!found || found.matches.length === 0) return false;
      const { from } = view.state.selection.main;
      // Last match with m.to <= from (since matches are sorted by from, and non-overlapping matches also by to).
      const idx = firstEndingAfter(found.matches, from) - 1;
      return select(view, idx >= 0 ? found.matches[idx] : found.matches.at(-1));
    },
    replaceNext() {
      const found = current();
      if (!found?.query || found.matches.length === 0) return false;
      const { from, to } = view.state.selection.main;
      const idx = findExactMatchIndex(found.matches, from, to);
      const selected = idx >= 0 ? found.matches[idx] : undefined;
      if (!selected) return select(view, nextAfter(found.matches, from));
      const insert = view.state.toText(replacementFor(found.query, selected));
      view.dispatch({
        changes: { from, to, insert },
        selection: EditorSelection.cursor(from + insert.length),
        userEvent: "input.replace",
      });
      const updated = current();
      if (updated) select(view, nextAfter(updated.matches, from + insert.length));
      return true;
    },
    replaceAll() {
      const found = current();
      if (!found?.query || found.matches.length === 0) return false;
      const query = found.query;
      const changes: ChangeSpec[] = found.matches.map((m) => ({
        from: m.from,
        to: m.to,
        insert: view.state.toText(replacementFor(query, m)),
      }));
      view.dispatch({ changes, userEvent: "input.replace.all", scrollIntoView: true });
      return true;
    },
  };
}
