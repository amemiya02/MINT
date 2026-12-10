import { toString as paragraphText } from "mdast-util-to-string";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";

const parser = unified().use(remarkParse).use(remarkFrontmatter).use(remarkGfm).use(remarkMath);

const taskLineHint = /(?:^|[\r\n])[ \t>]*?(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:[ \t\r\n]|$)/;
const simpleTaskLine = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\])([ \t]+(.*)|[ \t]*)$/;
const inlineMarkup = /[*_`~[\]<\\&$]/;

interface MarkdownTask {
  checked: boolean;
  label: string;
  location: { line: number; from: number; to: number; text: string };
}

/**
 * Fast block-aware scan for plain single-line task lists. Returns `null` if any
 * task item uses inline Markdown, blockquotes, or multi-line continuations so the
 * full remark parser handles complex cases with 100% fidelity.
 */
function fastScanTasks(source: string, lines: readonly string[]): MarkdownTask[] | null {
  const tasks: MarkdownTask[] = [];
  const hasBom = source.startsWith("\uFEFF");
  let i = 0;
  const firstLine = hasBom ? (lines[0] ?? "").slice(1) : (lines[0] ?? "");
  if (firstLine === "---") {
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
  for (; i < lines.length; i++) {
    const rawLine = lines[i] ?? "";
    const line = i === 0 && hasBom ? rawLine.slice(1) : rawLine;
    const trimmed = line.replace(/^ {0,3}/, "");
    if (fenceChar) {
      let c = 0;
      while (c < trimmed.length && trimmed[c] === fenceChar) c++;
      if (c >= fenceLen && /^[ \t]*$/.test(trimmed.slice(c))) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (mathBlock) {
      if (/^\$\$[ \t]*$/.test(trimmed)) mathBlock = false;
      continue;
    }
    if (trimmed.startsWith(">")) return null;
    const fenceOpen = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceOpen) {
      const m = fenceOpen[1] as string;
      if (m[0] !== "`" || !trimmed.slice(m.length).includes("`")) {
        fenceChar = m[0] as string;
        fenceLen = m.length;
        continue;
      }
    }
    if (/^\$\$[ \t]*$/.test(trimmed)) {
      mathBlock = true;
      continue;
    }
    const match = simpleTaskLine.exec(line);
    if (!match) continue;
    const prefix = match[1] as string;
    const mark = match[2] as string;
    const tail = match[3] as string;
    const rest = match[4] ?? "";
    if (rest.trim() === "" || inlineMarkup.test(rest)) return null;
    // Check next line for lazy/indented paragraph continuation (non-empty, non-list, non-heading/fence).
    const next = lines[i + 1];
    if (
      next !== undefined &&
      next.trim() !== "" &&
      !/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/.test(next) &&
      !/^[ \t]*(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|\$\$|---|\*\*\*|___)/.test(next)
    ) {
      return null;
    }
    const leadSpaces = tail.length - rest.length;
    const from = prefix.length + leadSpaces + Number(i === 0 && hasBom);
    tasks.push({
      checked: mark !== " ",
      label: rest.replace(/\s+/g, " ").trim(),
      location: { line: i + 1, text: rawLine, from, to: rawLine.trimEnd().length },
    });
  }
  return tasks;
}

/** Keep the original line alongside the label so navigation can detect a stale result. */
export function markdownTasks(source: string): MarkdownTask[] {
  if (!taskLineHint.test(source)) return [];
  const lines = source.split(/\r\n|\n|\r/);
  const fast = fastScanTasks(source, lines);
  if (fast !== null) return fast;

  const tasks: MarkdownTask[] = [];
  visit(parser.parse(source), "listItem", (item) => {
    const paragraph = item.children[0];
    if (item.checked == null || paragraph?.type !== "paragraph" || !paragraph.position) return;
    const { line, column } = paragraph.position.start;
    const text = lines[line - 1] ?? "";
    // remark skips the leading BOM when reporting columns on the first line.
    const rawFrom = column - 1 + Number(line === 1 && source.startsWith("\uFEFF"));
    const trimmedEnd = text.trimEnd().length;
    const from = Math.min(rawFrom, trimmedEnd);
    tasks.push({
      checked: item.checked,
      label: paragraphText(paragraph).replace(/\s+/g, " ").trim(),
      location: { line, text, from, to: Math.max(from, trimmedEnd) },
    });
  });
  return tasks;
}
