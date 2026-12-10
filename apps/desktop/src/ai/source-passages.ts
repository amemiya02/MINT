import { parser } from "@lezer/markdown";
import { dialectParserExtensions, type EditorDialect } from "@mint/editor";
import { allowedMaterials, type NamedMaterial, type TaskContext } from "./writing-sender.ts";

export interface SourceExcerpt
  extends Pick<NamedMaterial, "name" | "range" | "format" | "sourceFile"> {
  readonly quote: string;
  readonly imageId?: string;
  /** One-based line in the text actually sent. A material label may also name an original range. */
  readonly line: number;
}

export interface SourcePassage {
  readonly from: number;
  readonly claim: string;
  readonly excerpts: readonly SourceExcerpt[];
}

export function sourceMaterials(context?: TaskContext) {
  return allowedMaterials(context);
}

export function hasSourceMaterials(context?: TaskContext) {
  return sourceMaterials(context).length > 0;
}

function splitFrame(reply: string) {
  const start = /<source-passages>/i.exec(reply);
  if (!start) return { text: reply, frame: undefined };
  const closing = /^([\s\S]*)<\/source-passages>\s*$/i.exec(
    reply.slice(start.index + start[0].length),
  );
  // An unclosed `<source-passages>` mention is ordinary prose, not a trailing frame.
  if (!closing) return { text: reply, frame: undefined };
  return {
    text: reply.slice(0, start.index).replace(/(?:\r\n|\r|\n){1,2}[\t ]*$/, ""),
    frame: closing[1],
  };
}

export function draftText(reply: string) {
  return splitFrame(reply).text;
}

function readEntries(frame: string | undefined): readonly unknown[] {
  if (!frame) return [];
  try {
    const entries: unknown = JSON.parse(frame);
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

const parserCache = new Map<number, ReturnType<typeof parser.configure>>();
function getPassageParser(dialect: EditorDialect) {
  const key =
    (dialect.gfm ? 1 : 0) |
    (dialect.math ? 2 : 0) |
    (dialect.frontMatter ? 4 : 0) |
    (dialect.wikilinks ? 8 : 0) |
    (dialect.extended.toc ? 16 : 0) |
    (dialect.extended.highlight ? 32 : 0) |
    (dialect.extended.superscript ? 64 : 0) |
    (dialect.extended.subscript ? 128 : 0);
  let cached = parserCache.get(key);
  if (!cached) {
    cached = parser.configure(dialectParserExtensions(dialect));
    parserCache.set(key, cached);
  }
  return cached;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13 /* \r */) {
      line++;
      if (i + 1 < index && text.charCodeAt(i + 1) === 10 /* \n */) i++;
    } else if (ch === 10 /* \n */) {
      line++;
    }
  }
  return line;
}

export function readDraftPassages(
  reply: string,
  dialect: EditorDialect,
  context?: TaskContext,
  taskCopy?: string,
) {
  const materials = sourceMaterials(context);
  if (!materials.length) return { text: taskCopy ?? reply, passages: [] };
  const { text, frame } =
    taskCopy === undefined
      ? splitFrame(reply)
      : {
          text: taskCopy,
          frame: /^\s*<source-passages>([\s\S]*)<\/source-passages>\s*$/i.exec(reply)?.[1],
        };
  const byClaim = new Map<string, SourceExcerpt[]>();
  for (const entry of readEntries(frame)) {
    if (!entry || typeof entry !== "object") continue;
    const { claim, material, quote, image } = entry as Record<string, unknown>;
    if (typeof claim !== "string" || typeof material !== "number" || !Number.isInteger(material))
      continue;
    const source = materials[material - 1];
    if (!source) continue;
    const excerpts = byClaim.get(claim) ?? [];
    const { name, range, format, sourceFile, imageId } = source;
    if (source.image) {
      if (image !== true || !imageId || excerpts.some((entry) => entry.imageId === imageId))
        continue;
      excerpts.push({ name, range, format, imageId, quote: "", line: 1 });
      byClaim.set(claim, excerpts);
      continue;
    }
    if (typeof quote !== "string" || !quote.trim()) continue;
    const normalizedSource = source.text.replace(/\r\n|\r/g, "\n");
    const normalizedQuote = quote.replace(/\r\n|\r/g, "\n");
    const index = normalizedSource.indexOf(normalizedQuote);
    if (index < 0 || normalizedSource.indexOf(normalizedQuote, index + 1) >= 0) continue;
    const line = lineNumberAt(normalizedSource, index);
    if (
      excerpts.some(
        (entry) =>
          entry.name === name &&
          entry.range === range &&
          entry.format === format &&
          entry.sourceFile?.path === sourceFile?.path &&
          entry.sourceFile?.line === sourceFile?.line &&
          entry.line === line &&
          entry.quote === quote,
      )
    )
      continue;
    excerpts.push({ name, range, format, sourceFile, quote, line });
    byClaim.set(claim, excerpts);
  }

  const passages: SourcePassage[] = [];
  // Normalize CRLF before Lezer parses so front matter (`---\r\n...\r\n---`) is recognized cleanly.
  const hasCr = text.includes("\r");
  const parseText = hasCr ? text.replace(/\r\n|\r/g, "\n") : text;
  const origOffsets = hasCr ? buildCrMap(text) : null;
  getPassageParser(dialect)
    .parse(parseText)
    .iterate({
      enter({ name, from, to }) {
        if (name !== "Paragraph" && name !== "TableCell") return;
        for (const { segment, index } of sentences.segment(parseText.slice(from, to))) {
          const claim = segment.trim();
          if (claim) {
            const normFrom = from + index + segment.length - segment.trimStart().length;
            passages.push({
              from: origOffsets ? (origOffsets[normFrom] ?? normFrom) : normFrom,
              claim,
              excerpts: byClaim.get(claim) ?? [],
            });
          }
        }
        return false;
      },
    });
  return { text, passages };
}

function buildCrMap(text: string): number[] {
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    map.push(i);
    if (text.charCodeAt(i) === 13 && text.charCodeAt(i + 1) === 10) i++;
  }
  map.push(text.length);
  return map;
}
