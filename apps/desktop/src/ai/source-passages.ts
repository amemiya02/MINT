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

const parsers = new Map<string, ReturnType<typeof parser.configure>>();

function passageParser(dialect: EditorDialect) {
  const key = JSON.stringify(dialect);
  const known = parsers.get(key) ?? parser.configure(dialectParserExtensions(dialect));
  parsers.set(key, known);
  return known;
}

export function readDraftPassages(
  reply: string,
  dialect: EditorDialect,
  context?: TaskContext,
  taskCopy?: string,
) {
  const materials = allowedMaterials(context);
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
    const { name, range, format, sourceFile, imageId } = source;
    let excerpt: SourceExcerpt;
    if (source.image) {
      if (image !== true || !imageId) continue;
      excerpt = { name, range, format, imageId, quote: "", line: 1 };
    } else {
      if (typeof quote !== "string" || !quote.trim()) continue;
      const text = source.text.replace(/\r\n?/g, "\n");
      const passage = quote.replace(/\r\n?/g, "\n");
      const index = text.indexOf(passage);
      if (index < 0 || text.indexOf(passage, index + 1) >= 0) continue;
      const line = text.slice(0, index).split("\n").length;
      excerpt = { name, range, format, sourceFile, quote, line };
    }
    const excerpts = byClaim.get(claim) ?? [];
    const same = JSON.stringify(excerpt);
    if (excerpts.some((known) => JSON.stringify(known) === same)) continue;
    byClaim.set(claim, [...excerpts, excerpt]);
  }

  const passages: SourcePassage[] = [];
  // Normalize CRLF before Lezer parses so front matter (`---\r\n...\r\n---`) is recognized cleanly.
  const hasCr = text.includes("\r");
  const parseText = hasCr ? text.replace(/\r\n|\r/g, "\n") : text;
  const origOffsets = hasCr ? buildCrMap(text) : null;
  passageParser(dialect)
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
