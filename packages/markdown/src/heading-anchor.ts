import { fromMarkdown } from "mdast-util-from-markdown";
import { toString as headingText } from "mdast-util-to-string";

/** The base fragment used by Markdown heading links and the exported table of contents. */
function headingAnchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/**
 * GitHub-style heading anchors: lower case, punctuation dropped, spaces as
 * `-`; repeated anchors get `-1`, `-2`… appended.
 */
export function headingAnchors() {
  const occurrences = new Map<string, number>();
  return (text: string) => {
    const base = headingAnchor(text);
    let slug = base;
    while (occurrences.has(slug)) {
      const n = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, n);
      slug = `${base}-${n}`;
    }
    occurrences.set(slug, 0);
    return { base, id: slug };
  };
}

/** Unsuffixed repeated headings remain ambiguous. An explicit numbered anchor selects one occurrence. */
export function matchingHeadings<T extends { readonly text: string }>(
  headings: readonly T[],
  fragment: string,
): T[] {
  const next = headingAnchors();
  return headings.filter(({ text }) => {
    const { base, id } = next(text);
    return fragment === text || fragment === base || fragment === id;
  });
}

const inlineMarkupChars = /[*_`~[\]<\\&]/;

function extractHeadingText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (!inlineMarkupChars.test(trimmed)) return trimmed.replace(/\s+/g, " ");
  const tree = fromMarkdown(`# ${trimmed}`);
  const node = tree.children[0];
  return node ? headingText(node).replace(/\s+/g, " ").trim() : trimmed.replace(/\s+/g, " ");
}

/**
 * Heading text for resolving a fragment in Markdown that is not open in an editor.
 * Uses a fast block-aware line scanner that respects YAML front matter, fenced code,
 * and display math blocks without allocating an AST for the whole document.
 */
export function markdownHeadings(source: string): { text: string; line: number }[] {
  const headings: { text: string; line: number }[] = [];
  const raw = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const lines = raw.split(/\r\n|\n|\r/);
  let i = 0;

  // Skip leading YAML front matter so `title: ...` before `---` is never misread as a setext heading.
  if (lines[0] === "---") {
    for (let j = 1; j < lines.length; j++) {
      if (lines[j] === "---" || lines[j] === "...") {
        i = j + 1;
        break;
      }
    }
  }

  let fenceChar = "";
  let fenceLen = 0;
  let mathBlock = false;
  let prevParaText = "";
  let prevParaLine = 0;

  for (; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const stripped = line.replace(/^[ \t]*(?:>[ \t]?)+/, "");
    // Indented code block (4+ leading spaces or leading tab when not continuing a paragraph).
    if (!fenceChar && !mathBlock && !prevParaText && /^(?: {4}|\t)/.test(stripped)) continue;
    const body = stripped.replace(/^ {0,3}/, "");

    if (fenceChar) {
      let count = 0;
      while (count < body.length && body[count] === fenceChar) count++;
      if (count >= fenceLen && /^[ \t]*$/.test(body.slice(count))) {
        fenceChar = "";
        fenceLen = 0;
      }
      prevParaText = "";
      continue;
    }
    if (mathBlock) {
      if (/^\$\$[ \t]*$/.test(body)) mathBlock = false;
      prevParaText = "";
      continue;
    }

    const fenceOpen = /^(`{3,}|~{3,})/.exec(body);
    if (fenceOpen) {
      const marker = fenceOpen[1] as string;
      // Backtick info strings cannot contain backticks (CommonMark §4.5).
      if (marker[0] !== "`" || !body.slice(marker.length).includes("`")) {
        fenceChar = marker[0] as string;
        fenceLen = marker.length;
        prevParaText = "";
        continue;
      }
    }
    if (/^\$\$[ \t]*$/.test(body)) {
      mathBlock = true;
      prevParaText = "";
      continue;
    }

    // ATX heading: 1–6 `#` followed by space, tab, or end of line.
    if (body.charCodeAt(0) === 35 /* '#' */) {
      let hashes = 1;
      while (hashes < body.length && body.charCodeAt(hashes) === 35) hashes++;
      const nextCh = body.charCodeAt(hashes);
      if (hashes <= 6 && (hashes === body.length || nextCh === 32 || nextCh === 9)) {
        let content = body.slice(hashes).trim();
        // Strip optional closing sequence of `#` preceded by space/tab (or entire heading of `#`s).
        content = content.replace(/(?:^|[ \t])#+$/, "").trim();
        headings.push({ text: extractHeadingText(content), line: i + 1 });
        prevParaText = "";
        continue;
      }
    }

    // Setext heading underline (`===` or `---`) immediately after paragraph lines.
    if (prevParaText && /^(?:=+|-+)[ \t]*$/.test(body)) {
      headings.push({ text: extractHeadingText(prevParaText), line: prevParaLine });
      prevParaText = "";
      continue;
    }

    if (
      body.trim() === "" ||
      /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(body) ||
      /^(?:\*{3,}|-{3,}|_{3,})[ \t]*$/.test(body) ||
      /^</.test(body)
    ) {
      prevParaText = "";
    } else if (!prevParaText) {
      prevParaText = body.trim();
      prevParaLine = i + 1;
    } else {
      prevParaText += ` ${body.trim()}`;
    }
  }
  return headings;
}
