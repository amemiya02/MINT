import type { Text } from "@codemirror/state";
import { IterMode, Tree } from "@lezer/common";

/** How long the document is, as returned by {@link MintEditor.getWordCount}. */
export interface WordCount {
  /**
   * Words of the text as rendered (Markdown markers, link targets and front
   * matter left out). Each Chinese or Japanese character counts as a word;
   * elsewhere a word is a run of letters and digits, kept whole across
   * apostrophes, hyphens and decimal points.
   */
  readonly words: number;
  /** Characters of the same text, whitespace excluded. */
  readonly characters: number;
  /** Estimated reading time in whole minutes, rounded up: 300 Chinese/Japanese characters or 200 other words a minute. */
  readonly readingMinutes: number;
}

/** Nodes whose whole text is not part of the rendered document. */
const hiddenNodes = new Set([
  "FrontMatter",
  "LinkReference",
  "CodeInfo",
  "LinkTitle",
  "LinkLabel",
  "TaskMarker",
  "HorizontalRule",
]);
/** A URL is hidden behind the text of these; bare and `<…>` autolinks show it. */
const urlHiders = new Set(["Link", "Image"]);

const ideograph = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const word = /[\p{L}\p{N}\p{M}]+(?:['’.-][\p{L}\p{N}\p{M}]+)*/gu;
const nonSpace = /\S/gu;

const charactersPerMinute = 300;
const wordsPerMinute = 200;

interface Counts {
  ideographs: number;
  others: number;
  characters: number;
}

function isAsciiWordChar(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

function isAsciiJoiner(code: number): boolean {
  return code === 39 /* ' */ || code === 45 /* - */ || code === 46 /* . */;
}

/**
 * Count ideographs, other words, and non-whitespace characters inside one
 * visible slice with zero allocations on pure-ASCII slices.
 */
function countSlice(slice: string, out: Counts): void {
  const len = slice.length;
  let ascii = true;
  for (let i = 0; i < len; i++) {
    if (slice.charCodeAt(i) >= 128) {
      ascii = false;
      break;
    }
  }
  if (ascii) {
    let chars = 0;
    let words = 0;
    let inWord = false;
    for (let i = 0; i < len; i++) {
      const c = slice.charCodeAt(i);
      if (c > 32) chars++;
      if (isAsciiWordChar(c)) {
        if (!inWord) {
          words++;
          inWord = true;
        }
      } else if (
        inWord &&
        isAsciiJoiner(c) &&
        i + 1 < len &&
        isAsciiWordChar(slice.charCodeAt(i + 1))
      ) {
        // Stay inside the same word across apostrophe, hyphen, or decimal point.
      } else {
        inWord = false;
      }
    }
    out.characters += chars;
    out.others += words;
    return;
  }

  let hasIdeograph = false;
  ideograph.lastIndex = 0;
  while (ideograph.exec(slice) !== null) {
    out.ideographs++;
    hasIdeograph = true;
  }
  nonSpace.lastIndex = 0;
  while (nonSpace.exec(slice) !== null) {
    out.characters++;
  }
  const forWords = hasIdeograph ? slice.replace(ideograph, " ") : slice;
  word.lastIndex = 0;
  while (word.exec(forWords) !== null) {
    out.others++;
  }
}

/** Blocks counted child by child, so an edit in a long list recounts one item. */
const containers = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

/**
 * What each block counts to, by its syntax node. An incremental parse reuses the
 * nodes of unchanged blocks, so a recount only reads the blocks an edit touched.
 */
const blockCounts = new WeakMap<Tree, Counts>();

/**
 * Count the parsed document. Returns `null` when `deadline` (in `performance.now()`
 * time) passes first; blocks counted so far are remembered, so calling again continues.
 */
export function countTree(tree: Tree, doc: Text, deadline = Number.POSITIVE_INFINITY) {
  const total = countBlock(tree, 0, doc, deadline);
  return total && toWordCount(total);
}

function countBlock(node: Tree, from: number, doc: Text, deadline: number): Counts | null {
  const known = blockCounts.get(node);
  if (known) return known;
  const counts: Counts = { ideographs: 0, others: 0, characters: 0 };
  // Only blank space and hidden markers lie between the blocks of a container.
  const container =
    (node.type.isAnonymous || containers.has(node.type.name)) &&
    node.children.every((child) => child instanceof Tree);
  if (container) {
    for (let i = 0; i < node.children.length; i++) {
      const start = from + (node.positions[i] as number);
      const inner = countBlock(node.children[i] as Tree, start, doc, deadline);
      if (!inner) return null;
      counts.ideographs += inner.ideographs;
      counts.others += inner.others;
      counts.characters += inner.characters;
    }
  } else {
    if (performance.now() > deadline) return null;
    countVisible(node, doc.sliceString(from, from + node.length), counts);
  }
  blockCounts.set(node, counts);
  return counts;
}

/** Count the text of `source` that its syntax `node` does not hide. */
function countVisible(node: Tree, source: string, counts: Counts): void {
  let pos = 0;
  node.iterate({
    // Code is counted as written, whether or not its language has a grammar.
    mode: IterMode.IgnoreMounts,
    enter(ref) {
      const { name } = ref;
      const hidden =
        hiddenNodes.has(name) ||
        name.endsWith("Mark") ||
        (name === "URL" && urlHiders.has(ref.node.parent?.name ?? ""));
      if (!hidden) return true;
      if (ref.from > pos) countSlice(source.slice(pos, ref.from), counts);
      pos = Math.max(pos, ref.to);
      return false;
    },
  });
  if (pos < source.length) countSlice(source.slice(pos), counts);
}

function toWordCount({ ideographs, others, characters }: Counts): WordCount {
  return {
    words: ideographs + others,
    characters,
    readingMinutes: Math.ceil(ideographs / charactersPerMinute + others / wordsPerMinute),
  };
}

export function sameCount(a: WordCount, b: WordCount | null): boolean {
  return a.words === b?.words && a.characters === b.characters;
}
