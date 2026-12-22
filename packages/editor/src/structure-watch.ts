import { DocInput, syntaxTree } from "@codemirror/language";
import { MapMode } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import { type ChangedRange, type PartialParse, type Tree, TreeFragment } from "@lezer/common";
import { dialectParser } from "./dialect.ts";
import { headingsIn, type OutlineHeading, sameOutline } from "./outline.ts";
import { countTree, sameCount, type WordCount } from "./word-count.ts";

/** What a watcher of the outline sees. */
export interface OutlineView {
  /**
   * Every heading in document order; the same array until one of them changes.
   * Positions are left out: they shift with every edit above.
   */
  readonly headings: readonly Pick<OutlineHeading, "level" | "text">[];
  /** Index of the heading whose section the reader is in, or -1 before the first heading. */
  readonly current: number;
}

/** How long the document must be quiet before the rest of it is read. */
const quietMs = 150;
/** The longest one step may keep the main thread. */
const sliceMs = 8;

/** The text on screen, in editor offsets. Reads the layout. */
export function visibleRange(view: EditorView): { from: number; to: number } {
  // The part of the scroller inside the window, in document coordinates.
  const box = view.scrollDOM.getBoundingClientRect();
  const top = Math.max(box.top, 0) - view.documentTop;
  const bottom = Math.min(box.bottom, window.innerHeight) - view.documentTop;
  const first = view.lineBlockAtHeight(Math.max(top, 0) + 1);
  const last = view.lineBlockAtHeight(Math.max(bottom - 1, top + 1));
  return { from: first.from, to: Math.max(first.to, last.to) };
}

const watches = new WeakMap<EditorView, StructureWatch>();

/**
 * Follows the outline and the word count of the whole document while someone
 * watches them. Reading the document and counting happen in short steps once
 * typing pauses, so their cost never lands on a keystroke. Until then the
 * headings below the part the editor has parsed keep what was last known of them.
 *
 * The document is parsed here a second time, apart from the editor's own syntax
 * tree: that one is kept to the part around the screen, because the editor walks
 * all of it on every keystroke.
 */
export class StructureWatch {
  /** The one of `view`. Widgets are drawn before the editor around them is complete, so it is made on demand. */
  static of(view: EditorView): StructureWatch {
    let watch = watches.get(view);
    if (!watch) {
      watch = new StructureWatch(view);
      watches.set(view, watch);
    }
    return watch;
  }

  private readonly headingWatchers = new Set<(headings: OutlineView["headings"]) => void>();
  private readonly outlineWatchers = new Set<(outline: OutlineView) => void>();
  private readonly countWatchers = new Set<(count: WordCount) => void>();
  private headings: readonly OutlineHeading[] = [];
  private shown: OutlineView["headings"] = this.headings;
  /** Where the reader is: the cursor when it last moved, the text on screen after scrolling. */
  private position = 0;
  private current = -1;
  /** The last count reported; out of date from an edit until the next pause. */
  private count: WordCount | null = null;
  private counted = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The whole document's tree, or null from an edit until it has been read again. */
  private tree: Tree | null = null;
  private parse: PartialParse | null = null;
  /** What the next parse can take over from earlier ones. */
  private fragments: readonly TreeFragment[] = [];

  private constructor(private readonly view: EditorView) {}

  /** Watch the headings alone. Unlike {@link watchOutline} this never reads the layout. */
  watchHeadings(watcher: (headings: OutlineView["headings"]) => void): () => void {
    this.readHeadings();
    this.headingWatchers.add(watcher);
    watcher(this.shown);
    this.schedule(0);
    return () => this.leave(this.headingWatchers, watcher);
  }

  watchOutline(watcher: (outline: OutlineView) => void): () => void {
    this.readHeadings();
    if (this.outlineWatchers.size === 0) {
      this.position = this.readingPosition();
      this.current = this.section();
    }
    this.outlineWatchers.add(watcher);
    watcher({ headings: this.shown, current: this.current });
    this.schedule(0);
    return () => this.leave(this.outlineWatchers, watcher);
  }

  watchCount(watcher: (count: WordCount) => void): () => void {
    this.countWatchers.add(watcher);
    if (this.count && this.counted) {
      watcher(this.count);
    } else {
      // The next count is news to this watcher even if it is the same as the last one.
      this.count = null;
      this.schedule(0);
    }
    return () => this.leave(this.countWatchers, watcher);
  }

  /** The current position of a heading a watcher was told about, by its index. */
  headingPosition(index: number): number | undefined {
    return this.headings[index]?.from;
  }

  /** The outline of the whole document as it is now, positions in editor offsets. */
  outlineNow(): OutlineHeading[] {
    return headingsIn(this.read(), this.view.state.doc);
  }

  countNow(): WordCount {
    // Without a deadline the count always completes.
    return countTree(this.read(), this.view.state.doc) as WordCount;
  }

  update(update: ViewUpdate): void {
    const otherDialect =
      update.state.facet(dialectParser) !== update.startState.facet(dialectParser);
    if (update.docChanged || otherDialect) this.forget(update, otherDialect);
    if (update.docChanged) {
      this.position = update.changes.mapPos(this.position);
    }
    if (update.selectionSet) this.position = update.state.selection.main.head;
    if (this.followsHeadings) {
      // Without the whole tree, the editor's own knows the headings around the edit.
      const reparsed = syntaxTree(update.state) !== syntaxTree(update.startState);
      if (!this.tree && (update.docChanged || reparsed)) this.setHeadings(this.merged(update));
      else if (update.selectionSet) this.follow();
    }
    if (update.docChanged || otherDialect) this.schedule(quietMs);
  }

  scrolled(): void {
    if (this.outlineWatchers.size === 0) return;
    this.position = this.readingPosition();
    this.follow();
  }

  destroy(): void {
    clearTimeout(this.timer);
    this.headingWatchers.clear();
    this.outlineWatchers.clear();
    this.countWatchers.clear();
  }

  /** Nobody looks at most of the open documents: those keep their last count, but not the tree. */
  private leave<T>(watchers: Set<T>, watcher: T): void {
    watchers.delete(watcher);
    if (this.followsHeadings || this.countWatchers.size > 0) return;
    clearTimeout(this.timer);
    this.tree = this.parse = null;
    this.fragments = [];
  }

  private get followsHeadings(): boolean {
    return this.headingWatchers.size + this.outlineWatchers.size > 0;
  }

  /** Catch up when the first watcher of the headings arrives: nobody kept them until then. */
  private readHeadings(): void {
    if (this.followsHeadings) return;
    this.shown = this.headings = headingsIn(syntaxTree(this.view.state), this.view.state.doc);
  }

  /** The headings the tree covers, followed by what was known of the rest. */
  private merged({ state, changes }: ViewUpdate): OutlineHeading[] {
    const tree = syntaxTree(state);
    const headings = headingsIn(tree, state.doc);
    if (tree.length >= state.doc.length) return headings;
    // The block the parser stopped in may not be read to its end yet.
    const end = tree.topNode.lastChild?.from ?? 0;
    while ((headings.at(-1)?.from ?? -1) >= end) headings.pop();
    for (const heading of this.headings) {
      const from = changes.mapPos(heading.from, 1, MapMode.TrackAfter);
      if (from !== null && from >= end) headings.push({ ...heading, from });
    }
    return headings;
  }

  private setHeadings(headings: readonly OutlineHeading[]): void {
    const same = sameOutline(headings, this.headings);
    this.headings = headings;
    const current = this.section();
    if (!same) {
      this.shown = headings;
      for (const watcher of [...this.headingWatchers]) watcher(headings);
    } else if (current === this.current) return;
    this.current = current;
    this.publish();
  }

  private follow(): void {
    const current = this.section();
    if (current === this.current) return;
    this.current = current;
    this.publish();
  }

  private publish(): void {
    const outline: OutlineView = { headings: this.shown, current: this.current };
    for (const watcher of [...this.outlineWatchers]) watcher(outline);
  }

  /** The cursor while it is on screen, otherwise the top of the editor. Reads the layout. */
  private readingPosition(): number {
    const { from, to } = visibleRange(this.view);
    const { head } = this.view.state.selection.main;
    return head >= from && head <= to ? head : from;
  }

  private section(): number {
    let low = 0;
    let high = this.headings.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.headings[middle] as OutlineHeading).from <= this.position) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    if (!this.followsHeadings && this.countWatchers.size === 0) return;
    this.timer = setTimeout(() => this.step(), delay);
  }

  /** The document changed: keep what of the last parse still holds. */
  private forget({ changes }: ViewUpdate, otherDialect: boolean): void {
    this.tree = null;
    this.counted = false;
    if (this.parse) {
      // Typing cut the parse short. Take over what it has read, or it may never reach the end.
      this.parse.stopAt(this.parse.parsedPos);
      const partial = finish(this.parse);
      this.fragments = TreeFragment.addTree(partial, this.fragments, true);
      this.parse = null;
    }
    const ranges: ChangedRange[] = [];
    changes.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
    this.fragments = otherDialect ? [] : TreeFragment.applyChanges(this.fragments, ranges);
  }

  /** Read on until `deadline`. Returns the tree once the whole document is read. */
  private read(): Tree;
  private read(deadline: number): Tree | null;
  private read(deadline = Number.POSITIVE_INFINITY): Tree | null {
    if (this.tree) return this.tree;
    const { state } = this.view;
    this.parse ??= state.facet(dialectParser).startParse(new DocInput(state.doc), this.fragments);
    const tree = finish(this.parse, deadline);
    if (!tree) return null;
    this.parse = null;
    this.tree = tree;
    this.fragments = TreeFragment.addTree(tree);
    return tree;
  }

  /** Read a little more of the document; come back for the rest after pending input. */
  private step(): void {
    const { doc } = this.view.state;
    const deadline = performance.now() + sliceMs;
    const tree = this.read(deadline);
    const count = tree && this.countWatchers.size > 0 ? countTree(tree, doc, deadline) : null;
    if (!tree || (!count && this.countWatchers.size > 0)) {
      this.schedule(0);
      return;
    }
    if (this.followsHeadings) this.setHeadings(headingsIn(tree, doc));
    if (!count) return;
    this.counted = true;
    if (!sameCount(count, this.count)) {
      this.count = count;
      for (const watcher of [...this.countWatchers]) watcher(count);
    }
  }
}

function finish(parse: PartialParse): Tree;
function finish(parse: PartialParse, deadline: number): Tree | null;
function finish(parse: PartialParse, deadline = Number.POSITIVE_INFINITY): Tree | null {
  for (;;) {
    const tree = parse.advance();
    if (tree) return tree;
    if (performance.now() > deadline) return null;
  }
}
