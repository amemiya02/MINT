import { lastSeparator } from "../paths.ts";

/**
 * Fuzzy matching of a quick open query against a path. The query's letters
 * must appear in order (case-insensitive, spaces ignored). Consecutive letters
 * and letters at word starts score higher, and a match that fits in the file
 * name beats one spread across folder names.
 */

export interface FuzzyMatch {
  readonly score: number;
  /** Indices into the path of the matched characters, ascending. */
  readonly positions: readonly number[];
}

export interface PreparedFuzzyTarget {
  readonly text: string;
  readonly nameStart: number;
  readonly mask: number;
  readonly nameMask: number;
}

export interface FuzzyMatcher {
  readonly empty: boolean;
  match(text: string): FuzzyMatch | null;
  matchPrepared(target: PreparedFuzzyTarget): FuzzyMatch | null;
}

const fileNameBonus = 1000;
const consecutiveBonus = 5;
const wordStartBonus = 4;
const NEG_INF = -0x3fffffff;

// Reusable flat typed-array buffers eliminate per-candidate 2D array allocations.
let scoreBuf = new Int32Array(4096);
let fromBuf = new Int32Array(4096);

function ensureBuffers(size: number) {
  if (scoreBuf.length < size) {
    const next = Math.max(size, scoreBuf.length * 2);
    scoreBuf = new Int32Array(next);
    fromBuf = new Int32Array(next);
  }
}

function asciiLowerCode(code: number): number {
  return code >= 65 && code <= 90 ? code + 32 : code;
}

function charBit(code: number): number {
  const lc = asciiLowerCode(code);
  if (lc >= 97 && lc <= 122) return 1 << (lc - 97);
  if (lc >= 48 && lc <= 57) return 1 << (26 + ((lc - 48) % 6));
  return 0;
}

function asciiMask(text: string, from = 0): number {
  let mask = 0;
  for (let i = from; i < text.length; i++) mask |= charBit(text.charCodeAt(i));
  return mask;
}

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) >= 128) return false;
  return true;
}

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const b = text.charCodeAt(index - 1);
  if (
    b === 32 ||
    b === 47 ||
    b === 92 ||
    b === 95 ||
    b === 46 ||
    b === 45 ||
    b === 9 ||
    b === 10 ||
    b === 13
  ) {
    return true;
  }
  const h = text.charCodeAt(index);
  if (b < 128 && h < 128) return !(b >= 65 && b <= 90) && h >= 65 && h <= 90;
  const before = text.charAt(index - 1);
  if (/\s/.test(before)) return true;
  const here = text.charAt(index);
  return before === before.toLowerCase() && here !== here.toLowerCase();
}

/** Precompute filename offset and 32-bit ASCII bitmasks for repeated queries over static lists. */
export function prepareFuzzyTarget(text: string): PreparedFuzzyTarget {
  const nameStart = lastSeparator(text) + 1;
  return {
    text,
    nameStart,
    mask: asciiMask(text, 0),
    nameMask: asciiMask(text, nameStart),
  };
}

/**
 * Best-scoring placement of `needle`'s letters in `text[baseOffset..]` using
 * forward/backward window narrowing + reusable flat Int32Array DP.
 */
function alignWindow(
  needle: string,
  text: string,
  hay: string | null,
  baseOffset: number,
): FuzzyMatch | null {
  const n = needle.length;
  const endLimit = hay ? hay.length : text.length;
  if (n > endLimit - baseOffset) return null;

  // Forward subsequence check + earliest start of needle[0].
  let first0 = -1;
  let ni = 0;
  let nc = needle.charCodeAt(0);
  if (hay) {
    for (let i = baseOffset; i < endLimit; i++) {
      if (hay.charCodeAt(i) === nc) {
        if (ni === 0) first0 = i;
        if (++ni === n) break;
        nc = needle.charCodeAt(ni);
      }
    }
  } else {
    for (let i = baseOffset; i < endLimit; i++) {
      if (asciiLowerCode(text.charCodeAt(i)) === nc) {
        if (ni === 0) first0 = i;
        if (++ni === n) break;
        nc = needle.charCodeAt(ni);
      }
    }
  }
  if (ni < n) return null;

  // Backward scan to tighten the DP window to `[first0 .. lastEnd]`.
  let lastEnd = endLimit - 1;
  const lastChar = needle.charCodeAt(n - 1);
  if (hay) {
    while (lastEnd >= first0 && hay.charCodeAt(lastEnd) !== lastChar) lastEnd--;
  } else {
    while (lastEnd >= first0 && asciiLowerCode(text.charCodeAt(lastEnd)) !== lastChar) lastEnd--;
  }

  const offset = first0;
  const m = lastEnd - first0 + 1;
  const total = n * m;
  ensureBuffers(total);
  const score = scoreBuf;
  const from = fromBuf;
  score.fill(NEG_INF, 0, total);

  for (let i = 0; i < n; i++) {
    const ch = needle.charCodeAt(i);
    const rowOff = i * m;
    const prevOff = rowOff - m;
    let bestBefore = NEG_INF;
    let bestBeforeAt = -1;
    const jEnd = m - (n - 1 - i);
    for (let j = i; j < jEnd; j++) {
      if (i > 0 && j >= 2) {
        const candidate = score[prevOff + j - 2] as number;
        if (candidate > bestBefore) {
          bestBefore = candidate;
          bestBeforeAt = j - 2;
        }
      }
      const c = hay ? hay.charCodeAt(offset + j) : asciiLowerCode(text.charCodeAt(offset + j));
      if (c !== ch) continue;
      const posInSeg = offset - baseOffset + j;
      const own = 1 + (posInSeg === 0 || isWordStart(text, offset + j) ? wordStartBonus : 0);
      if (i === 0) {
        score[rowOff + j] = own;
        continue;
      }
      const adj = score[prevOff + j - 1] as number;
      const adjacent = adj > NEG_INF ? adj + consecutiveBonus : NEG_INF;
      if (adjacent >= bestBefore && adjacent > NEG_INF) {
        score[rowOff + j] = own + adjacent;
        from[rowOff + j] = j - 1;
      } else if (bestBefore > NEG_INF) {
        score[rowOff + j] = own + bestBefore;
        from[rowOff + j] = bestBeforeAt;
      }
    }
  }

  const lastOff = (n - 1) * m;
  let end = -1;
  let best = NEG_INF;
  for (let j = n - 1; j < m; j++) {
    const s = score[lastOff + j] as number;
    if (s > best) {
      best = s;
      end = j;
    }
  }
  if (end < 0) return null;
  const positions = new Array<number>(n);
  for (let i = n - 1, j = end; i >= 0; i--) {
    positions[i] = j + offset;
    j = from[i * m + j] as number;
  }
  return { score: best, positions };
}

/** Precompile a query once when matching against many candidates (Quick Open, Command Palette). */
export function createFuzzyMatcher(query: string): FuzzyMatcher {
  const needle = query.replace(/\s+/g, "").toLowerCase();
  if (needle === "") {
    const emptyMatch: FuzzyMatch = { score: 0, positions: [] };
    return { empty: true, match: () => emptyMatch, matchPrepared: () => emptyMatch };
  }
  const asciiNeedle = isAscii(needle);
  const needleMask = asciiMask(needle, 0);

  function matchInternal(text: string, nameStart: number, nameMask?: number): FuzzyMatch | null {
    if (needle.length > text.length) return null;
    // Fast ASCII zero-alloc path when needle is ASCII (avoids allocating `text.toLowerCase()`).
    const hay = asciiNeedle ? null : text.toLowerCase();
    if (nameMask === undefined || (nameMask & needleMask) === needleMask) {
      const inName = alignWindow(needle, text, hay, nameStart);
      if (inName) return { score: inName.score + fileNameBonus, positions: inName.positions };
    }
    return alignWindow(needle, text, hay, 0);
  }

  return {
    empty: false,
    match: (text) => matchInternal(text, lastSeparator(text) + 1),
    matchPrepared: (target) => {
      if ((target.mask & needleMask) !== needleMask) return null;
      return matchInternal(target.text, target.nameStart, target.nameMask);
    },
  };
}

/** Match `query` against `path`, or `null` if its letters do not all appear in order. */
export function fuzzyMatch(query: string, path: string): FuzzyMatch | null {
  return createFuzzyMatcher(query).match(path);
}
