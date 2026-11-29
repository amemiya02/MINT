import { renderHtml } from "@mint/markdown";
import type { ExportSource } from "./export-formats.ts";

const escapes: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  $: "\\$",
  "&": "\\&",
  "#": "\\#",
  "%": "\\%",
  _: "\\_",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

function escapeText(text: string) {
  return text.replace(/[\\{}$&#%_~^]/g, (char) => escapes[char] ?? char);
}

/**
 * A URL as `\href` reads it back intact, even inside another command's argument: `#`, `%`, `&`
 * and `~` are escaped, and anything TeX could misparse (braces, backslashes, spaces, non-ASCII)
 * is percent-encoded.
 */
function escapeUrl(url: string) {
  return url.replace(/[^\x21-\x7e]|[\\{}%#&~]/gu, (char) => {
    if ("%#&~".includes(char)) return `\\${char}`;
    try {
      return encodeURIComponent(char).replaceAll("%", "\\%");
    } catch {
      return "";
    }
  });
}

/** Schemes worth a live link in a standalone document; other links keep only their text. */
const linkable = /^(?:https?|ftps?|mailto):/i;

const headings = [
  "section",
  "subsection",
  "subsubsection",
  "paragraph",
  "subparagraph",
  "subparagraph",
];

/** A heading the author numbered by hand ("1.", "1.2", "3 Results", "一、", "（二）", "第三章", "IV."). */
const numberedHeading =
  /^(?:\d+(?:\.\d+)+\.?|\d+[.．、)）]|\d{1,2}\s|[(（][\d一二三四五六七八九十]+[)）]|[一二三四五六七八九十百〇零]+[、.．]|第[\d一二三四五六七八九十百千〇零]+[章节部分篇]|[IVX]+\.\s)/u;

/** `\item` and `\\` read a following `[` (and `\\` a `*`) as their own optional argument. */
function guardBracket(text: string, star = false) {
  return (star ? /^[[*]/ : /^\[/).test(text) ? `{}${text}` : text;
}

function renderTable(table: Element, cell: boolean): string {
  const rows = [
    ...table.querySelectorAll(
      ":scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr, :scope > tr",
    ),
  ]
    .map((row) => ({
      header: row.parentElement?.localName === "thead",
      cells: [...row.children].filter((c) => c.localName === "td" || c.localName === "th"),
    }))
    .filter((row) => row.cells.length);
  if (!rows.length) return "";
  const width = Math.max(...rows.map((row) => row.cells.length));
  const spec = Array.from({ length: width }, (_, i) => {
    const align = rows.find((row) => row.cells[i])?.cells[i]?.getAttribute("align");
    return align === "center" ? "c" : align === "right" ? "r" : "l";
  }).join("");
  const lines = ["\\hline"];
  rows.forEach(({ header, cells }, i) => {
    const values = Array.from({ length: width }, (_, column) => {
      const content = cells[column];
      if (!content) return "";
      const text = [...content.childNodes]
        .map((child) => renderNode(child, true))
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      return column === 0 ? guardBracket(text, true) : text;
    });
    lines.push(`${values.join(" & ")} \\\\`);
    if (header && !rows[i + 1]?.header) lines.push("\\hline");
  });
  if (lines.at(-1) !== "\\hline") lines.push("\\hline");
  const tabular = `\\begin{tabular}{${spec}}\n${lines.join("\n")}\n\\end{tabular}`;
  return cell ? tabular : `\n\\begin{center}\n${tabular}\n\\end{center}\n`;
}

/** `cell` renders inline content for a table cell, where a paragraph break or `\\` would end it. */
function renderNode(node: Node, cell = false): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(node.textContent ?? "");
  if (!(node instanceof Element)) return "";

  // KaTeX retains the author's TeX alongside the rendered equation.
  if (node.classList.contains("katex-display") || node.classList.contains("katex")) {
    const formula = node.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (formula)
      return node.classList.contains("katex-display") ? `\\[\n${formula}\n\\]\n` : `$${formula}$`;
  }
  const tag = node.localName;
  if (tag === "table") return renderTable(node, cell);
  const body = [...node.childNodes].map((child) => renderNode(child, cell)).join("");
  if (/^h[1-6]$/.test(tag)) {
    const starred = numberedHeading.test((node.textContent ?? "").trim()) ? "*" : "";
    return `\\${headings[Number(tag[1]) - 1]}${starred}{${body}}\n`;
  }
  switch (tag) {
    case "p":
      return cell ? `${body} ` : `${body}\n\n`;
    case "ul":
    case "ol": {
      const env = tag === "ul" ? "itemize" : "enumerate";
      return `\n\\begin{${env}}\n${body.trim()}\n\\end{${env}}\n`;
    }
    case "li":
      return `\\item ${guardBracket(body.trim())}`;
    case "em":
      return `\\emph{${body}}`;
    case "strong":
      return `\\textbf{${body}}`;
    case "code":
      return `\\texttt{${body}}`;
    case "a": {
      const href = node.getAttribute("href") ?? "";
      return linkable.test(href) ? `\\href{${escapeUrl(href)}}{${body}}` : body;
    }
    case "pre":
      return `\n\\begin{alltt}\n${escapeText(node.textContent ?? "").trimEnd()}\n\\end{alltt}\n`;
    case "blockquote":
      return `\n\\begin{quote}\n${body}\n\\end{quote}\n`;
    case "br":
      return cell ? " " : "\\\\\n";
    case "hr":
      return "\n\\noindent\\rule{\\linewidth}{0.4pt}\n";
    case "img":
      return escapeText(node.getAttribute("alt") ?? "");
    default:
      return body;
  }
}

export function encodeLatex({ text, dialect }: ExportSource): string {
  const fragment = document.createElement("template");
  fragment.innerHTML = renderHtml(text, dialect);
  const body = [...fragment.content.childNodes]
    .map((node) => renderNode(node))
    .join("")
    .trim();
  const hasHan = /\p{Script=Han}/u.test(body);
  // Without bookmarks hyperref never turns headings into PDF strings, which CJK text breaks.
  const hasLink = body.includes("\\href{");
  return `\\documentclass{article}
\\usepackage[T1]{fontenc}
\\usepackage{amsmath,amssymb,alltt}${hasHan ? "\n\\usepackage{CJKutf8}" : ""}${hasLink ? "\n\\usepackage[hidelinks,bookmarks=false]{hyperref}" : ""}
\\begin{document}${hasHan ? "\n\\begin{CJK*}{UTF8}{gbsn}" : ""}
${body}${hasHan ? "\n\\end{CJK*}" : ""}
\\end{document}
`;
}
