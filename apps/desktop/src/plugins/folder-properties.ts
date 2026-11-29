import { parse, stringify } from "yaml";
import { type FolderViewProps, useFolderDocuments } from "./folder-documents.ts";

export interface FolderDocument {
  path: string;
  properties: Record<string, unknown>;
}

export function propertiesOf(source: string): Record<string, unknown> {
  if (!source.startsWith("---") && !source.startsWith("\uFEFF---")) return {};
  const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*\r?$/m.exec(source);
  if (header?.index !== 0) return {};
  try {
    const values = parse(header[1] ?? "");
    if (values && typeof values === "object" && !Array.isArray(values)) return values;
  } catch {
    // Malformed front matter still belongs to a browsable document.
  }
  return {};
}

/**
 * The tags a `tags` property lists: a list's items, or a single value, where a string may list
 * several separated by ASCII or full-width commas (`tags: 检索, 评测`). Numbers count as tags.
 */
export function tagsOf(value: unknown): string[] {
  const values: unknown[] = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，]/)
      : [value];
  const tags = values
    .filter((tag) => typeof tag === "string" || (typeof tag === "number" && Number.isFinite(tag)))
    .map((tag) => String(tag).trim())
    .filter(Boolean);
  return [...new Set(tags)];
}

/** A property value as the table shows it: lists and maps in YAML flow style. */
export function propertyText(value: unknown): string {
  return typeof value === "object" && value !== null
    ? stringify(value, { collectionStyle: "flow", lineWidth: 0 }).trimEnd()
    : String(value);
}

function blank(value: unknown) {
  return (
    value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)
  );
}

const collator = new Intl.Collator(undefined, { numeric: true });

/**
 * `items` ordered by `keyOf`, stably: numbers by value, anything else by its text with digits
 * compared as numbers. Items without a value come last in either direction.
 */
export function sortedBy<T>(
  items: readonly T[],
  keyOf: (item: T) => unknown,
  descending: boolean,
): T[] {
  return [...items].sort((x, y) => {
    const a = keyOf(x);
    const b = keyOf(y);
    if (blank(a) || blank(b)) return Number(blank(a)) - Number(blank(b));
    const order =
      typeof a === "number" && typeof b === "number" && Number.isFinite(a) && Number.isFinite(b)
        ? a - b
        : collator.compare(propertyText(a), propertyText(b));
    return descending ? -order : order;
  });
}

function documentProperties(path: string, source: string): FolderDocument {
  return { path, properties: propertiesOf(source) };
}

export function useFolderProperties(props: FolderViewProps, revision = 0) {
  return useFolderDocuments(props, documentProperties, revision);
}
