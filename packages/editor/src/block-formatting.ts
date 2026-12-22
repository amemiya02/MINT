// biome-ignore lint/style/noRestrictedImports: formatting commands need the whole list, for 200 ms at most.
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { ChangeSpec, EditorState, Line } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";

export type ListKind = "bullet" | "ordered" | "task";

/** The syntax tree of the whole document. For commands only: too slow for every key press. */
export function fullTree(state: EditorState): Tree {
  return ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
}

/** The distinct lines touched by the selection, in document order. */
export function selectedLines(state: EditorState): Line[] {
  const lines = new Map<number, Line>();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    // A selection ending at the start of a line does not include that line.
    const endLine = state.doc.lineAt(range.to);
    const last =
      range.to > range.from && endLine.from === range.to ? endLine.number - 1 : endLine.number;
    for (let n = first; n <= Math.max(first, last); n++) lines.set(n, state.doc.line(n));
  }
  return [...lines.values()].sort((a, b) => a.number - b.number);
}

/** Blocks whose lines only mean something together: a list marker inside would break them. */
const wholeBlocks = new Set([
  "FencedCode",
  "CodeBlock",
  "HTMLBlock",
  "CommentBlock",
  "BlockMath",
  "FrontMatter",
  "Table",
]);

const isWhole = ({ name }: SyntaxNode) => wholeBlocks.has(name);
/** Blocks a list marker would break, too: an underlined heading, a rule, a link definition. */
const notItems = (node: SyntaxNode) =>
  isWhole(node) || /^(SetextHeading[12]|HorizontalRule|LinkReference)$/.test(node.name);

/** The innermost node at `pos` that `matches`. */
function around(
  syntax: Tree,
  pos: number,
  matches: (node: SyntaxNode) => boolean,
): SyntaxNode | null {
  for (let node: SyntaxNode | null = syntax.resolveInner(pos, 1); node; node = node.parent) {
    if (matches(node)) return node;
  }
  return null;
}

const contentStart = (line: Line) => line.from + (line.text.length - line.text.trimStart().length);

/** Where the syntax of a line's innermost list item is. Offsets are document positions. */
interface ItemStart {
  readonly kind: ListKind;
  readonly from: number;
  /** End of the marker itself, without the space after it. */
  readonly markTo: number;
  /** Where the item's content starts. A task's box is part of the content. */
  readonly contentFrom: number;
  /** End of a task's box and the space after it. */
  readonly boxTo: number;
}

/** The text of an item, over all its lines, or a paragraph. */
const isText = ({ name }: { readonly name: string }) => name === "Paragraph" || name === "Task";

function itemOn(state: EditorState, syntax: Tree, line: Line): ItemStart | null {
  let from = -1;
  let markTo = -1;
  syntax.iterate({
    from: line.from,
    to: line.to,
    enter(node) {
      if (node.name === "ListMark" && node.from >= line.from) [from, markTo] = [node.from, node.to];
    },
  });
  if (from === -1) return null;
  const rest = state.sliceDoc(markTo, line.to);
  const contentFrom = markTo + (/^[ \t]*/.exec(rest)?.[0].length ?? 0);
  const box = /^\[[ xX]\](?=[ \t]|$)[ \t]*/.exec(state.sliceDoc(contentFrom, line.to));
  const ordered = /\d/.test(state.sliceDoc(from, markTo));
  return {
    kind: box ? "task" : ordered ? "ordered" : "bullet",
    from,
    markTo,
    contentFrom,
    boxTo: contentFrom + (box?.[0].length ?? 0),
  };
}

/** The column after `text` if it starts at `column`. A tab goes on to the next multiple of four. */
function columnAfter(text: string, column = 0): number {
  let end = column;
  for (const char of text) end += char === "\t" ? 4 - (end % 4) : 1;
  return end;
}

/** The end of the block quote markers at the start of a line, of those in front of `before`. */
function quotedFrom(syntax: Tree, line: Line, before = line.to): number {
  let end = line.from;
  syntax.iterate({
    from: line.from,
    to: before,
    enter(node) {
      if (node.name === "QuoteMark" && node.from >= line.from && node.to <= before) {
        end = Math.max(end, node.to);
      }
    },
  });
  return end;
}

/** What a changed marker does to the indentation of a line below it, in columns. */
interface Move {
  readonly delta: number;
  /** Where the item starts: nothing in it moves further out than that. */
  readonly start: number;
}

/** The moves of a line, and where its indentation starts: behind the quotes the items are in. */
type Moves = Map<number, { readonly at: number; readonly moves: readonly Move[] }>;

/** Where text starts in what the list of an item is in: another item, a quote or the document. */
function textColumn({ doc }: EditorState, item: SyntaxNode): number {
  const outer = item.parent?.parent;
  const mark = outer?.getChild(outer.name === "ListItem" ? "ListMark" : "QuoteMark");
  if (!mark) return 0;
  const line = doc.lineAt(mark.from);
  if (outer?.name !== "ListItem") return columnAfter(line.text.slice(0, mark.to - line.from)) + 1;
  const space = /^[ \t]*/.exec(line.text.slice(mark.to - line.from))?.[0].length ?? 0;
  return columnAfter(line.text.slice(0, mark.to - line.from + space));
}

/**
 * Keep what belongs to a list item where it is in the list when its marker becomes `width` wide.
 * What is below a wider or narrower marker moves along with the item's text. Without a marker (0)
 * each block in the item starts where the marker was, in line with the items after it.
 */
function reindent(
  state: EditorState,
  syntax: Tree,
  item: ItemStart,
  width: number,
  lines: Moves,
): void {
  const node = around(syntax, item.from, ({ name }) => name === "ListItem");
  if (!node) return;
  const { doc } = state;
  const column = (line: Line, pos: number) => columnAfter(line.text.slice(0, pos - line.from));
  const first = doc.lineAt(item.from);
  const start = column(first, item.from);
  const content = start + width;
  const along = content - column(first, item.contentFrom);
  const code = width === 0 ? textColumn(state, node) - column(first, item.contentFrom) : along;

  let quotes = 0;
  for (let outer = node.parent; outer; outer = outer.parent) {
    if (outer.name === "Blockquote") quotes++;
  }
  const quoted = new RegExp(`^(?:[ \\t]*>){${quotes}}`);

  let delta = 0;
  for (let block = node.firstChild; block; block = block.nextSibling) {
    if (block.name === "QuoteMark") continue;
    const top = doc.lineAt(block.from);
    const isCode = block.name === "CodeBlock";
    const aligned = width === 0 && top.number > first.number;
    // A nested list begins, for the parser, where the text of the item around it does.
    const inside = top.text.slice(block.from - top.from);
    const from = block.from + inside.length - inside.trimStart().length;
    // Code after a nested list is, by its indentation, in the last item of that list. The parser
    // takes tabs there for code. It goes where the list goes.
    const inList = isCode && block.prevSibling?.name.endsWith("List");
    if (isCode && !inList) delta = code;
    else if (!inList) delta = aligned ? start - column(top, from) : along;
    // A tab may reach far enough for a wider marker as it is.
    const reaches = column(top, from) >= content && /\t/.test(top.text.slice(0, from - top.from));
    if (delta === 0 || (delta > 0 && top.number > first.number && reaches)) continue;
    for (let n = Math.max(top.number, first.number + 1); n <= doc.lineAt(block.to).number; n++) {
      const line = doc.line(n);
      const quote = quoted.exec(line.text)?.[0].length;
      const indented = line.text.length - line.text.slice(quote).trimStart().length;
      // Lines that are not indented under the item (lazy continuations, blank lines) stay.
      if (quote === undefined || indented === line.text.length) continue;
      if (columnAfter(line.text.slice(0, indented)) <= start) continue;
      const moves = lines.get(n)?.moves ?? [];
      lines.set(n, { at: line.from + quote, moves: [...moves, { delta, start }] });
    }
  }
}

/**
 * Make the selected lines items of a `kind` list. Lines that all are already become
 * paragraphs again; items of another kind change their marker and keep their content.
 */
export function toggleList(view: EditorView, kind: ListKind): boolean {
  const { state } = view;
  const syntax = fullTree(state);
  const lines = new Map<number, Line>();
  for (const line of selectedLines(state)) {
    if (around(syntax, contentStart(line), notItems)) continue;
    // A cursor in a paragraph of several lines means the paragraph: its first line gets the marker.
    const paragraph = state.selection.main.empty
      ? around(syntax, contentStart(line), isText)
      : null;
    const start = paragraph ? state.doc.lineAt(paragraph.from) : line;
    if (start.text.trim() !== "" || state.selection.main.empty) lines.set(start.number, start);
  }
  const targets = [...lines.values()].map((line) => ({ line, item: itemOn(state, syntax, line) }));
  if (targets.length === 0) return false;

  const off = targets.every(({ item }) => item?.kind === kind);
  const changes: ChangeSpec[] = [];
  const moves: Moves = new Map();
  /** The next number at each indentation; a deeper list starts over under every item. */
  const numbers: { column: number; next: number }[] = [];
  for (const { line, item } of targets) {
    const quoted = quotedFrom(syntax, line);
    const text = state.sliceDoc(quoted, line.to);
    const from = item?.from ?? quoted + (text.length - text.trimStart().length);
    let mark = "";
    if (!off) {
      if (kind === "ordered") {
        const column = from - line.from;
        while (numbers.length > 0 && (numbers.at(-1)?.column ?? 0) > column) numbers.pop();
        let level = numbers.at(-1);
        if (level?.column !== column) {
          const own =
            item?.kind === "ordered"
              ? Number.parseInt(state.sliceDoc(item.from, item.markTo), 10)
              : numberAfter(state, syntax, line, column);
          level = { column, next: own };
          numbers.push(level);
        }
        mark = `${level.next++}. `;
      } else {
        // A task keeps the marker of the item it was made from.
        const keeps = item && (kind === "task" || item.kind === "task");
        const old = keeps ? state.sliceDoc(item.from, item.markTo) : "-";
        mark = `${kind === "bullet" && /\d/.test(old) ? "-" : old} `;
      }
    }
    const box = !off && kind === "task" ? "[ ] " : "";
    if (item) {
      if (!off && item.kind === kind && kind !== "ordered") continue;
      changes.push({ from, to: item.boxTo, insert: mark + box });
      reindent(state, syntax, item, mark.length, moves);
    } else {
      changes.push({ from, insert: mark + box });
    }
  }
  const touched = new Set(targets.map(({ line }) => line.number));
  if (off) {
    // A line without its marker would become part of the item above it, and an item that
    // does not start with 1 part of the line above it: keep them apart, inside their quote.
    for (const { line, item } of targets) {
      const quote = state.sliceDoc(line.from, quotedFrom(syntax, line, item?.from));
      const above = line.number > 1 ? state.doc.line(line.number - 1) : null;
      const written = above && state.sliceDoc(quotedFrom(syntax, above), above.to).trim() !== "";
      // Behind the marker of another item it starts a line of its own as it is.
      const alone = item && /^[\s>]*$/.test(state.sliceDoc(line.from, item.from));
      if (alone && written && !touched.has(above.number)) {
        changes.push({ from: line.from, insert: `${quote}\n` });
      }
      const text = item && around(syntax, item.contentFrom, isText);
      const last = text ? state.doc.lineAt(text.to) : line;
      const below = last.number < state.doc.lines ? state.doc.line(last.number + 1) : null;
      const next = below && !touched.has(below.number) ? itemOn(state, syntax, below) : null;
      if (below && next && /^(?!1[.)])\d/.test(state.sliceDoc(next.from, next.markTo))) {
        changes.push({ from: last.to, insert: `\n${quote}` });
      }
    }
  }
  for (const [number, { at, moves: list }] of moves) {
    const { from, text } = state.doc.line(number);
    const indent = /^[ \t]*/.exec(text.slice(at - from))?.[0] ?? "";
    const quote = columnAfter(text.slice(0, at - from));
    const end = columnAfter(indent, quote);
    const delta = list.reduce((sum, move) => sum + move.delta, 0);
    const column = Math.max(end + delta, Math.min(...list.map((move) => move.start)));
    if (indent.includes("\t")) {
      changes.push({ from: at, to: at + indent.length, insert: " ".repeat(column - quote) });
    } else if (column > end) {
      changes.push({ from: at, insert: " ".repeat(column - end) });
    } else {
      changes.push({ from: at, to: at + end - column });
    }
  }
  return dispatch(view, changes);
}

/** The number an ordered item at `line` starts with: one more than the item above it, if any. */
function numberAfter(state: EditorState, syntax: Tree, line: Line, column: number): number {
  let n = line.number - 1;
  while (n > 0 && state.doc.line(n).text.trim() === "") n--;
  if (n === 0) return 1;
  const above = state.doc.line(n);
  const item = itemOn(state, syntax, above);
  if (!item || item.from - above.from !== column) return 1;
  const number = Number.parseInt(state.sliceDoc(item.from, item.markTo), 10);
  return Number.isNaN(number) ? 1 : number + 1;
}

/**
 * Put the selected lines in a block quote, or take them out of the outermost one
 * they are all in. Paragraphs and blocks that only work as a whole are quoted whole.
 */
export function toggleQuote(view: EditorView): boolean {
  const { state } = view;
  const syntax = fullTree(state);
  const lines = new Map<number, Line>();
  for (const line of selectedLines(state)) {
    const block = around(
      syntax,
      contentStart(line),
      (node) => isWhole(node) || node.name === "Paragraph",
    );
    if (block?.name === "FrontMatter") continue;
    const first = block ? state.doc.lineAt(block.from).number : line.number;
    const last = block ? state.doc.lineAt(block.to).number : line.number;
    for (let n = first; n <= last; n++) lines.set(n, state.doc.line(n));
  }
  if (lines.size === 0) return false;
  const quote = /^ {0,3}>[ \t]?/;
  const targets = [...lines.values()];
  // The marker may be left out where a quoted paragraph goes on.
  const continues = (line: Line) =>
    around(syntax, contentStart(line), ({ name }) => name === "Paragraph")?.parent?.name ===
      "Blockquote" && line.text.trim() !== "";
  const off = targets.every((line) => quote.test(line.text) || continues(line));
  return dispatch(
    view,
    targets.map((line) => {
      if (!off)
        return { from: line.from, insert: line.text === "" && targets.length > 1 ? ">" : "> " };
      const mark = quote.exec(line.text)?.[0] ?? "";
      // Of a tab after the marker, only the first column belongs to it.
      const rest = mark.endsWith("\t") ? columnAfter(mark) - mark.length : 0;
      return { from: line.from, to: line.from + mark.length, insert: " ".repeat(rest) };
    }),
  );
}

function dispatch(view: EditorView, specs: readonly ChangeSpec[]): boolean {
  if (specs.length === 0) return false;
  const changes = view.state.changes(specs);
  view.dispatch({
    changes,
    selection: view.state.selection.map(changes, 1),
    userEvent: "input.format",
    scrollIntoView: true,
  });
  return true;
}
