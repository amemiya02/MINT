import { type DocumentReference, documentReferences, type EditorDialect } from "@mint/editor";
import type { FolderValues, IndexedDocument, Projection } from "../folder/folder-index.ts";
import { indexWikilinks } from "../folder/wikilinks.ts";
import { resolveFrom } from "../paths.ts";

export interface FolderReference extends DocumentReference {
  readonly sourceText: string;
  readonly dialect: EditorDialect;
  readonly sourcePath: string;
  readonly targetPath: string;
}

/** Revalidate a disk occurrence against the open draft, including reference definitions. */
export function locateCitation(
  link: FolderReference,
  draft: string,
): DocumentReference | undefined {
  if (draft === link.sourceText) return link;
  const spelling = link.sourceText.slice(link.from, link.to);
  function occurrences(source: string) {
    return documentReferences(source, link.dialect).filter(
      (ref) =>
        source.slice(ref.from, ref.to) === spelling &&
        ref.target.path === link.target.path &&
        ref.target.fragment === link.target.fragment &&
        ref.target.wikilink === link.target.wikilink,
    );
  }
  const matches = occurrences(draft);
  if (!matches.length) return;
  const sameContext = (ref: DocumentReference) =>
    ref.context === link.context && ref.column === link.column;
  const original = occurrences(link.sourceText);
  if (original.length === 1 && matches.length === 1) return matches[0];
  const contextual = matches.filter(sameContext);
  if (contextual.length === 1 && original.filter(sameContext).length === 1) return contextual[0];
  // Repeated identical lines can still be located if the text up to the occurrence,
  // or from the occurrence to the end, stayed byte-for-byte the same.
  if (original.length !== matches.length) return;
  const fromStart = draft.startsWith(link.sourceText.slice(0, link.to)) ? link.from : -1;
  const endOffset = link.to + draft.length - link.sourceText.length;
  const toEnd = draft.endsWith(link.sourceText.slice(link.from)) ? endOffset : -1;
  const anchored = matches.filter((ref) => ref.from === fromStart || ref.to === toEnd);
  return anchored.length === 1 ? anchored[0] : undefined;
}

/** A document's links to other documents, as written. */
export interface DocumentLinks {
  readonly document: IndexedDocument;
  readonly links: readonly {
    readonly ref: DocumentReference;
    /** The path a Markdown link leads to. A wikilink depends on the other documents: `null`. */
    readonly target: string | null;
  }[];
}

const projections = new Map<string, Projection<DocumentLinks>>();

/** The links of a document in this dialect. The same dialect gives the same function. */
export function linksIn(dialect: EditorDialect): Projection<DocumentLinks> {
  const key = JSON.stringify(dialect);
  let project = projections.get(key);
  if (!project) {
    project = (document) => ({
      document,
      links: documentReferences(document.text, dialect).map((ref) => ({
        ref,
        target: ref.target.wikilink
          ? null
          : ref.target.path
            ? resolveFrom(document.path, ref.target.path)
            : document.path,
      })),
    });
    projections.set(key, project);
  }
  return project;
}

/** Where the folder's links lead: to `target` for backlinks, to any listed document for the graph. */
export function folderReferences(
  root: string,
  { paths, values }: FolderValues<DocumentLinks>,
  dialect: EditorDialect,
  target?: string,
): FolderReference[] {
  const targets = target === undefined ? new Set(paths) : new Set([target]);
  const wiki = dialect.wikilinks ? indexWikilinks(root, paths) : null;
  const results: FolderReference[] = [];
  for (const { document, links } of values) {
    for (const { ref, target: resolved } of links) {
      let targetPath = resolved;
      if (targetPath === null) {
        const matches = wiki?.(document.path, ref.target.path);
        if (matches?.length !== 1 || !matches[0]) continue;
        targetPath = matches[0];
      }
      if (!targets.has(targetPath)) continue;
      const { path: sourcePath, text: sourceText } = document;
      results.push({ ...ref, sourcePath, targetPath, sourceText, dialect });
    }
  }
  return results;
}
