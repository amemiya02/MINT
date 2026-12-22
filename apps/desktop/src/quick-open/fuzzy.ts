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
  /** The text in lower case, as long as the text itself. */
  readonly lower: string;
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

function asciiMask(lower: string, from = 0): number {
  let mask = 0;
  for (let i = from; i < lower.length; i++) {
    const code = lower.charCodeAt(i);
    if (code >= 97 && code <= 122) mask |= 1 << (code - 97);
    else if (code >= 48 && code <= 57) mask |= 1 << (26 + ((code - 48) % 6));
  }
  return mask;
}

/** Lower case, one unit for each unit of `text`: a few letters ("İ") would otherwise get longer. */
function lowerCase(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return Array.from(text, (char) => {
    const small = char.toLowerCase();
    return small.length === char.length ? small : char;
  }).join("");
}

const separators = new Set([..." /\\_.-\t\n\r"].map((char) => char.charCodeAt(0)));

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const b = text.charCodeAt(index - 1);
  if (separators.has(b)) return true;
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
  const lower = lowerCase(text);
  return { text, lower, nameStart, mask: asciiMask(lower), nameMask: asciiMask(lower, nameStart) };
}

/**
 * Best-scoring placement of `needle`'s letters in `text[baseOffset..]` using
 * forward/backward window narrowing + reusable flat Int32Array DP.
 */
function alignWindow(
  needle: string,
  { text, lower }: PreparedFuzzyTarget,
  baseOffset: number,
): FuzzyMatch | null {
  const n = needle.length;
  if (n > text.length - baseOffset) return null;

  // Do all the letters appear in order? Start from the first place of the first one.
  const first0 = lower.indexOf(needle.charAt(0), baseOffset);
  for (let i = 0, at = baseOffset; i < n; i++, at++) {
    at = lower.indexOf(needle.charAt(i), at);
    if (at < 0) return null;
  }
  const lastEnd = lower.lastIndexOf(needle.charAt(n - 1));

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
      if (lower.charCodeAt(offset + j) !== ch) continue;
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
  const needleMask = asciiMask(needle);

  function matchPrepared(target: PreparedFuzzyTarget): FuzzyMatch | null {
    if (needle === "") return { score: 0, positions: [] };
    if ((target.mask & needleMask) !== needleMask) return null;
    if ((target.nameMask & needleMask) === needleMask) {
      const inName = alignWindow(needle, target, target.nameStart);
      if (inName) return { score: inName.score + fileNameBonus, positions: inName.positions };
    }
    return alignWindow(needle, target, 0);
  }

  return {
    empty: needle === "",
    match: (text) => matchPrepared(prepareFuzzyTarget(text)),
    matchPrepared,
  };
}
