import { commonmarkLanguage, markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { type Extension, Facet } from "@codemirror/state";
import { GFM, type MarkdownConfig, type MarkdownParser, parser } from "@lezer/markdown";
import type { Dialect, ExtendedSyntax } from "@mint/markdown";
import {
  highlightSyntax,
  subscriptSyntax,
  superscriptSyntax,
  tocSyntax,
} from "./extended-syntax.ts";
import { footnoteSyntax } from "./footnote-syntax.ts";
import { FrontMatter } from "./front-matter.ts";
import { MathSyntax } from "./math-syntax.ts";
import { wikilinkSyntax } from "./wikilink-syntax.ts";

/** Folder-scoped document references are a reading feature of the editor. */
export interface EditorDialect extends Dialect {
  readonly wikilinks?: boolean;
}

type Switches = Omit<Dialect, "extended"> & ExtendedSyntax;

/**
 * Lezer parser extensions for each dialect switch. The table is exhaustive
 * over the dialect, so adding a switch to the dialect fails type checking
 * until the editor says how to parse it.
 */
const parserExtensions: { readonly [K in keyof Switches]: readonly MarkdownConfig[] } = {
  gfm: [...GFM, footnoteSyntax],
  math: [MathSyntax],
  mermaid: [], // plain fenced code; rendered by the Mermaid block widget
  frontMatter: [FrontMatter],
  toc: [tocSyntax], // rendered by the table of contents block widget
  highlight: [highlightSyntax],
  superscript: [superscriptSyntax],
  subscript: [subscriptSyntax],
};

/** The Lezer extensions a dialect enables. */
export function dialectParserExtensions(dialect: EditorDialect): MarkdownConfig[] {
  const switches: Switches = { ...dialect, ...dialect.extended };
  const extensions = (Object.keys(parserExtensions) as (keyof Switches)[]).flatMap((key) =>
    switches[key] ? parserExtensions[key] : [],
  );
  if (dialect.wikilinks) extensions.push(wikilinkSyntax);
  return extensions;
}

const parsers = new Map<string, MarkdownParser>();

/**
 * The parser that reads the Markdown of a whole document and nothing else: code
 * blocks and HTML stay plain text, so no grammar is loaded or run for them.
 */
export function documentParser(dialect: EditorDialect): MarkdownParser {
  const { extended, wikilinks = false, ...switches } = dialect;
  const key = JSON.stringify([switches, extended, wikilinks]);
  let configured = parsers.get(key);
  if (!configured) {
    configured = parser.configure(dialectParserExtensions(dialect));
    parsers.set(key, configured);
  }
  return configured;
}

/** The {@link documentParser} for the dialect of an editor. */
export const dialectParser = Facet.define<MarkdownParser, MarkdownParser>({
  combine: (parsers) => parsers[0] ?? parser,
});

/** Markdown language support configured for exactly the syntax in `dialect`. */
export function markdownSupport(dialect: EditorDialect): Extension {
  return [
    dialectParser.of(documentParser(dialect)),
    markdown({
      base: commonmarkLanguage,
      // Fenced code is highlighted by its language; grammars load on first use.
      codeLanguages: languages,
      // Enter/Backspace on list and quote markup: see markup-continuation.ts.
      addKeymap: false,
      extensions: dialectParserExtensions(dialect),
    }),
  ];
}
