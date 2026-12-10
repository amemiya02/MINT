import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";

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

// Cache by immutable (Tree, Text) pair so repeated getWordCount() calls with no
// edit (e.g. tab switches or unchanged re-renders) return in O(1).
const treeCache = new WeakMap<Tree, WeakMap<Text, WordCount>>();

export function countWords(state: EditorState): WordCount {
  const tree = ensureSyntaxTree(state, state.doc.length, 1000) ?? syntaxTree(state);
  const byDoc = treeCache.get(tree);
  const cached = byDoc?.get(state.doc);
  if (cached) return cached;

  const counts: Counts = { ideographs: 0, others: 0, characters: 0 };
  let pos = 0;
  tree.iterate({
    enter(node) {
      const name = node.name;
      const hidden =
        hiddenNodes.has(name) ||
        name.endsWith("Mark") ||
        (name === "URL" && urlHiders.has(node.node.parent?.name ?? ""));
      if (!hidden) return true;
      if (node.from > pos) countSlice(state.sliceDoc(pos, node.from), counts);
      pos = Math.max(pos, node.to);
      return false;
    },
  });
  if (pos < state.doc.length) countSlice(state.sliceDoc(pos), counts);

  const minutes = counts.ideographs / charactersPerMinute + counts.others / wordsPerMinute;
  const result: WordCount = {
    words: counts.ideographs + counts.others,
    characters: counts.characters,
    readingMinutes: Math.ceil(minutes),
  };
  let nextByDoc = byDoc;
  if (!nextByDoc) {
    nextByDoc = new WeakMap<Text, WordCount>();
    treeCache.set(tree, nextByDoc);
  }
  nextByDoc.set(state.doc, result);
  return result;
}
