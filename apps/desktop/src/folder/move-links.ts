import type { DocumentReference, EditorDialect } from "@mint/editor";
import { linksIn } from "../backlinks/references.ts";
import { reasonOf } from "../errors.ts";
import type { Translate } from "../i18n/index.ts";
import {
  baseName,
  isAbsolutePath,
  isDocumentPath,
  parentPath,
  rebasePath,
  relativePath,
  resolveFrom,
} from "../paths.ts";
import type { DirectoryEntry, DocumentEdit, Platform } from "../platform/platform.ts";
import type { FolderTree } from "./file-tree.ts";
import type { FolderIndex } from "./folder-index.ts";
import { indexWikilinks } from "./wikilinks.ts";

/** Moving or renaming a document, or a folder with everything in it. */
export interface Move {
  readonly from: string;
  readonly to: string;
  readonly kind: DirectoryEntry["kind"];
}

/** One step of a move: a document's new text and place, or a rename that leaves contents alone. */
export type MoveStep =
  | DocumentEdit
  | { readonly from: string; readonly to: string; readonly before?: undefined };

interface TargetOption {
  path: string;
  /** Exact source to substitute, or null when the original still resolves. */
  replacement: string | null;
  unavailable?: boolean;
}

interface MoveReference {
  ref: DocumentReference;
  start: number;
  end: number;
  options: TargetOption[];
}

export interface MovePreview {
  move: Move;
  dialect: EditorDialect;
  moveOnly: MoveStep;
  documents: { path: string; before: string; references: MoveReference[] }[];
  /** Documents that cannot be read, whose links therefore stay as they are. */
  unreadable: readonly string[];
}

function standardReference(
  before: string,
  ref: DocumentReference,
  path: string,
  moved: (path: string) => string,
): MoveReference | undefined {
  const newSource = moved(path);
  const oldTarget = resolveFrom(path, ref.target.path);
  const newTarget = moved(oldTarget);
  if (resolveFrom(newSource, ref.target.path) === newTarget) return;
  const raw = before.slice(ref.destinationFrom, ref.destinationTo);
  const angle = raw.startsWith("<") && raw.endsWith(">");
  const url = angle ? raw.slice(1, -1) : raw;
  const suffix = url.match(/[?#][\s\S]*$/)?.[0] ?? "";
  const newPath = isAbsolutePath(ref.target.path)
    ? newTarget
    : relativePath(parentPath(newSource), newTarget);
  const encoded = newPath
    .replaceAll("\\", "/")
    .split("/")
    .map((segment, index) =>
      index === 0 && /^[a-z]:$/i.test(segment)
        ? segment
        : encodeURIComponent(segment).replaceAll("(", "%28").replaceAll(")", "%29"),
    )
    .join("/");
  const href = encoded + suffix;
  return {
    ref,
    start: ref.destinationFrom,
    end: ref.destinationTo,
    options: [{ path: oldTarget, replacement: angle ? `<${href}>` : href }],
  };
}

/** Prefer a folder-qualified path. A directory name may contain wikilink syntax,
 * so also try spellings which omit it, using the same resolver as navigation. */
function wikilinkPath(
  root: string,
  source: string,
  target: string,
  resolve: ReturnType<typeof indexWikilinks>,
) {
  const rooted = relativePath(root, target);
  const relative = relativePath(parentPath(source), target);
  const spellings = [
    rooted.includes("/") && rooted === rooted.trimStart() ? rooted : `/${rooted}`,
    baseName(target),
    relative.startsWith("../") ? relative : `./${relative}`,
  ];
  return spellings.find((name) => {
    if (/[#|[\]\r\n]/.test(name)) return false;
    const matches = resolve(source, name.trim());
    return matches.length === 1 && matches[0] === target;
  });
}

function wikiReference(
  before: string,
  ref: DocumentReference,
  root: string,
  newSource: string,
  moved: (path: string) => string,
  candidates: readonly string[],
  resolveAfter: ReturnType<typeof indexWikilinks>,
): MoveReference | undefined {
  if (!candidates.length) return;
  const after = resolveAfter(newSource, ref.target.path);
  if (
    candidates.length === after.length &&
    candidates.every((p) => moved(p) === p && after.includes(p))
  )
    return;
  const raw = before.slice(ref.destinationFrom, ref.destinationTo);
  const tail = before.slice(ref.destinationTo, ref.to);
  const options = candidates.map((path): TargetOption => {
    const target = moved(path);
    if (after.length === 1 && after[0] === target) return { path, replacement: null };
    const qualified = wikilinkPath(root, newSource, target, resolveAfter);
    if (!qualified) return { path, replacement: null, unavailable: true };
    const hash = raw.indexOf("#");
    const pathPart = hash < 0 ? raw : raw.slice(0, hash);
    const destination =
      pathPart.replace(ref.target.path, () => qualified) + (hash < 0 ? "" : raw.slice(hash));
    // Without an explicit alias, the original target (including its anchor) was the visible label.
    // Inside a table row, escape the alias pipe so it does not split the cell.
    const inTable =
      tail === "\\|]]" ||
      /(?:^|[^\\])\|/.test(ref.context.replace(before.slice(ref.from, ref.to), ""));
    const pipe = inTable ? "\\|" : "|";
    const alias = tail === "]]" || tail === "|]]" || tail === "\\|]]" ? `${pipe}${raw}]]` : tail;
    return { path, replacement: `[[${destination}${alias}` };
  });
  if (options.length === 1 && !options[0]?.replacement && !options[0]?.unavailable) return;
  return { ref, start: ref.from, end: ref.to, options };
}

export async function previewMove(
  index: FolderIndex,
  move: Move,
  dialect: EditorDialect,
): Promise<MovePreview> {
  const { from, to, kind } = move;
  const { root } = index;
  const moved = (path: string) => rebasePath(path, from, to);
  const contents = await index.read();
  const paths = [...contents.paths];
  const readable = [...contents.documents];
  const unreadable = contents.unreadable.map(({ path }) => path);
  if (kind === "file" && !paths.includes(from)) {
    // The moved document itself may be one the folder does not list, e.g. in an ignored folder.
    const document = await index.readOne(from);
    paths.unshift(from);
    if ("text" in document) readable.unshift(document);
    else unreadable.unshift(from);
  }
  const wiki = dialect.wikilinks
    ? {
        before: indexWikilinks(root, paths),
        after: indexWikilinks(root, paths.map(moved).filter(isDocumentPath)),
      }
    : null;
  const documents: MovePreview["documents"] = [];
  for (const { document, links } of await index.derive(readable, linksIn(dialect))) {
    const { path, text } = document;
    const references = links.flatMap(({ ref }) => {
      if (!ref.target.path) return [];
      const reference = ref.target.wikilink
        ? wiki &&
          wikiReference(
            text,
            ref,
            root,
            moved(path),
            moved,
            wiki.before(path, ref.target.path),
            wiki.after,
          )
        : standardReference(text, ref, path, moved);
      return reference ? [reference] : [];
    });
    if (references.length) documents.push({ path, before: text, references });
  }
  const text = kind === "file" && readable.find(({ path }) => path === from)?.text;
  return {
    move,
    dialect,
    moveOnly: typeof text === "string" ? { from, to, before: text, after: text } : { from, to },
    documents,
    unreadable,
  };
}

/** A newly discovered reference or a changed set of wiki choices invalidates confirmation. */
export async function validateMovePreview(index: FolderIndex, preview: MovePreview, t: Translate) {
  const current = await previewMove(index, preview.move, preview.dialect);
  const previous = new Map(preview.documents.map((doc) => [doc.path, JSON.stringify(doc)]));
  for (const doc of current.documents) {
    if (previous.get(doc.path) !== JSON.stringify(doc))
      throw new Error(t("move.changed", { path: doc.path }));
    previous.delete(doc.path);
  }
  const removed = previous.keys().next().value;
  if (removed !== undefined) throw new Error(t("move.changed", { path: removed }));
}

export type TargetChoices = ReadonlyMap<DocumentReference, string>;

export function selectedOption(reference: MoveReference, choices: TargetChoices) {
  return reference.options.length === 1
    ? reference.options[0]
    : reference.options.find((option) => option.path === choices.get(reference.ref));
}

/** The steps that move the document or folder and update every link to the chosen target. */
export function moveEdits(preview: MovePreview, choices: TargetChoices): MoveStep[] {
  const { from, to, kind } = preview.move;
  let move = preview.moveOnly;
  const edits: MoveStep[] = [];
  for (const { path, before, references } of preview.documents) {
    // Reference-style Markdown links can share a definition. Replace its destination only once.
    const replacements = new Map<number, { end: number; text: string }>();
    for (const reference of references) {
      const option = selectedOption(reference, choices);
      if (!option || option.unavailable) throw new Error("Unresolved wikilink target");
      if (option.replacement !== null)
        replacements.set(reference.start, { end: reference.end, text: option.replacement });
    }
    const sorted = [...replacements].sort(([a], [b]) => a - b);
    let after = before;
    if (sorted.length > 0) {
      const parts: string[] = [];
      let cursor = 0;
      for (const [start, change] of sorted) {
        parts.push(before.slice(cursor, start), change.text);
        cursor = change.end;
      }
      parts.push(before.slice(cursor));
      after = parts.join("");
    }
    if (kind === "file" && path === from) {
      move = { from, to, before, after };
    } else if (after !== before) {
      // By now the folder has moved, and this document with it.
      const at = rebasePath(path, from, to);
      edits.push({ from: at, to: at, before, after });
    }
  }
  return [move, ...edits];
}

/** The steps that take back a move: every text and path as it was. */
export function inverse(steps: readonly MoveStep[]): MoveStep[] {
  return steps.toReversed().map((step) => {
    const { from, to } = step;
    return step.before === undefined
      ? { from: to, to: from }
      : { from: to, to: from, before: step.after, after: step.before };
  });
}

/** Take the steps in order, or none of them: a step that fails takes back the ones before it. */
export async function applyMove(
  platform: Platform,
  tree: FolderTree,
  steps: readonly MoveStep[],
  {
    dirty,
    moved,
  }: {
    /** Whether a document has unsaved changes, which must not be mixed into a move. */
    dirty: (path: string) => boolean;
    /** Something now has another path; also called when a failed move is taken back. */
    moved: (from: string, to: string) => void;
  },
  t: Translate,
) {
  async function apply(step: MoveStep) {
    const { from, to } = step;
    try {
      if (step.before === undefined) await platform.rename(from, to);
      else await platform.applyDocumentEdit(step);
    } catch (error) {
      throw new Error(`${from === to ? from : `${from} → ${to}`}: ${reasonOf(error)}`);
    }
    if (from === to) {
      tree.index.changed([to]);
      return;
    }
    tree.moved(from, to);
    moved(from, to);
  }
  const applied: MoveStep[] = [];
  try {
    for (const step of steps) {
      if (step.before !== undefined && step.before !== step.after && dirty(step.from))
        throw new Error(t("move.dirty", { path: step.from }));
      await apply(step);
      applied.push(step);
    }
  } catch (error) {
    const failures = [reasonOf(error)];
    for (const step of inverse(applied)) {
      try {
        await apply(step);
      } catch (rollbackError) {
        failures.push(reasonOf(rollbackError));
      }
    }
    throw new Error(failures.join("\n"));
  }
}
