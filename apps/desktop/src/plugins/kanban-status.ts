import { isMap, isScalar, parseDocument } from "yaml";
import { createTranslator, type MessageKey, type Translate } from "../i18n/index.ts";

const defaultColumns = [
  "kanban.todo",
  "kanban.inProgress",
  "kanban.done",
] as const satisfies readonly MessageKey[];
const locales = [createTranslator("en"), createTranslator("zh-CN")];

/** The default column a status names in any UI language ("Done", "done", "已完成"), or -1. */
function defaultColumnOf(status: string) {
  const name = status.trim().toLowerCase();
  return defaultColumns.findIndex((key) => locales.some((t) => t(key).toLowerCase() === name));
}

export interface KanbanColumn {
  /** The column heading. */
  label: string;
  /** What moving a card here writes; "" for documents without a status, which takes no drops. */
  status: string;
}

/**
 * The board's columns for the statuses its documents carry: the three default columns, each
 * gathering its status in every UI language, then every other status in the order found. A card
 * moved into a default column gets the spelling the folder already uses most for it, or the
 * current UI language's label in a folder that has none yet.
 */
export function kanbanColumns(statuses: readonly string[], t: Translate): KanbanColumn[] {
  const spellings = defaultColumns.map(() => new Map<string, number>());
  const others: string[] = [];
  for (const status of statuses) {
    const column = spellings[defaultColumnOf(status)];
    const spelling = status.trim();
    if (column) column.set(spelling, (column.get(spelling) ?? 0) + 1);
    else if (!others.includes(status)) others.push(status);
  }
  return [
    ...defaultColumns.map((key, i) => {
      let status = t(key);
      let count = 0;
      for (const [spelling, n] of spellings[i] ?? []) {
        if (n > count) [status, count] = [spelling, n];
      }
      return { label: t(key), status };
    }),
    ...others.map((status) => ({ label: status || t("kanban.unassigned"), status })),
  ];
}

/** The column a document with `status` sits in, among the columns `kanbanColumns` gave. */
export function columnOf(columns: readonly KanbanColumn[], status: string) {
  const index = defaultColumnOf(status);
  return index >= 0 ? columns[index] : columns.find((column) => column.status === status);
}

/** Splice only the status scalar, keeping comments, the BOM and original line endings. */
export function withStatus(source: string, status: string): string {
  const newline = source.match(/\r?\n/)?.[0] ?? "\n";
  const encoded = JSON.stringify(status);
  const opening = /^\uFEFF?---[ \t]*\r?\n/.exec(source);
  if (!opening) {
    const bom = source.startsWith("\uFEFF") ? 1 : 0;
    return (
      source.slice(0, bom) +
      ["---", `status: ${encoded}`, "---", ""].join(newline) +
      source.slice(bom)
    );
  }
  const offset = opening[0].length;
  const closing = /^(?:---|\.\.\.)[ \t]*\r?$/m.exec(source.slice(offset));
  if (!closing) throw new Error("Missing front matter delimiter");
  const header = source.slice(offset, offset + closing.index);
  const doc = parseDocument(header);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents)))
    throw new Error("Invalid front matter");
  if (!doc.has("status")) {
    if (isMap(doc.contents) && doc.contents.flow)
      throw new Error("Cannot append to a flow mapping");
    return `${source.slice(0, offset)}status: ${encoded}${newline}${source.slice(offset)}`;
  }
  const node = doc.get("status", true);
  if (
    !isScalar(node) ||
    !node.range ||
    node.anchor ||
    node.tag ||
    !["QUOTE_SINGLE", "QUOTE_DOUBLE", "PLAIN"].includes(node.type ?? "")
  )
    throw new Error("Unsupported status scalar");
  const [from, to] = node.range;
  let value = encoded;
  if (node.type === "QUOTE_SINGLE" && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(status))
    value = `'${status.replaceAll("'", "''")}'`;
  if (
    node.type === "PLAIN" &&
    /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(status) &&
    parseDocument(status).toJS() === status
  )
    value = status;
  if (from === to) value = ` ${value} `;
  return source.slice(0, offset + from) + value + source.slice(offset + to);
}
