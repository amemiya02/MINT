import type { MintEditor, OutlineView } from "@mint/editor";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { reasonOf } from "../errors.ts";
import { type Translate, useT } from "../i18n/index.ts";
import { documentExtensions, lastSeparator, relativePath } from "../paths.ts";
import type { FileMatches, FolderSearchQuery, LineMatch, Platform } from "../platform/platform.ts";
import type { LineRange } from "../tabs/tab-store.ts";
import { isComposing } from "../ui/composing.ts";
import { Icon } from "../ui/Icon.tsx";
import { IconButton } from "../ui/IconButton.tsx";
import { MatchOptions, plainMatching } from "../ui/MatchOptions.tsx";
import { Pane } from "../ui/Pane.tsx";
import { useBatches } from "../ui/useBatches.tsx";

export interface FolderSearchProps {
  readonly platform: Platform;
  readonly editor: MintEditor | null;
  readonly documentName: string | null;
  readonly folder: string | null;
  /** Changes every time search is invoked, so the panel refocuses its field. */
  readonly request: number;
  readonly onOpenDocument: (path: string, select?: LineRange) => void;
  readonly onClose: () => void;
}

type Status =
  | { readonly kind: "idle" }
  | { readonly kind: "searching" }
  | { readonly kind: "done"; readonly truncated: boolean }
  /** The regular expression is invalid. */
  | { readonly kind: "invalid" }
  | { readonly kind: "failed"; readonly reason: string };

/** Typing pauses this long before a new search starts. */
const debounceMs = 120;
/** The backend's cap on matching lines (`search::MAX_LINES`), quoted in the truncation notice. */
const maxLines = 10_000;

interface HeadingMatch {
  /** The heading's place in the outline. */
  readonly index: number;
  readonly level: number;
  readonly text: string;
}

function useHeadingMatches(
  editor: MintEditor | null,
  platform: Platform,
  query: FolderSearchQuery,
) {
  const [matches, setMatches] = useState<readonly HeadingMatch[]>([]);
  const [status, setStatus] = useState<Status["kind"]>("idle");
  useEffect(() => {
    setMatches([]);
    if (!editor || !query.pattern) {
      setStatus("idle");
      return;
    }
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    let searched: OutlineView["headings"] | null = null;
    const stop = editor.watchOutline(({ headings }) => {
      // Moving to another section reports the same headings again.
      if (searched === headings) return;
      searched = headings;
      const current = ++generation;
      clearTimeout(timer);
      setMatches([]);
      setStatus("searching");
      timer = setTimeout(async () => {
        try {
          const indices = await platform.matchSearchLabels(
            query,
            headings.map((h) => h.text),
          );
          if (current !== generation) return;
          setMatches(
            indices.flatMap((index) => {
              const heading = headings[index];
              return heading ? [{ index, level: heading.level, text: heading.text }] : [];
            }),
          );
          setStatus("done");
        } catch {
          if (current === generation) setStatus("invalid");
        }
      }, debounceMs);
    });
    return () => {
      generation++;
      clearTimeout(timer);
      stop();
    };
  }, [editor, platform, query]);
  return { matches, status };
}

/** Search folder file names and contents alongside the active draft's headings. */
export function FolderSearch(props: FolderSearchProps) {
  const { platform, folder, editor, documentName, request, onOpenDocument, onClose } = props;
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [pattern, setPattern] = useState("");
  const [options, setOptions] = useState(plainMatching);
  const [files, setFiles] = useState<readonly FileMatches[]>([]);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const query = useMemo(() => ({ pattern, ...options }), [pattern, options]);
  const headings = useHeadingMatches(editor, platform, query);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per invocation.
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [request]);

  useEffect(() => {
    setFiles([]);
    if (folder === null || query.pattern === "") {
      setStatus({ kind: "idle" });
      return;
    }
    setStatus({ kind: "searching" });
    let live = true;
    let cancel: (() => void) | null = null;
    // Files arriving in quick succession are shown together, once per frame.
    let buffer: FileMatches[] = [];
    let frame = 0;
    const flush = () => {
      frame = 0;
      const arrived = buffer;
      buffer = [];
      setFiles((shown) =>
        [...shown, ...arrived].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      );
    };
    const timer = setTimeout(() => {
      platform
        .searchFolder(folder, query, documentExtensions, {
          onFile(file) {
            if (!live) return;
            buffer.push(file);
            if (frame === 0) frame = requestAnimationFrame(flush);
          },
          onDone({ truncated }) {
            if (!live) return;
            cancelAnimationFrame(frame);
            flush();
            setStatus({ kind: "done", truncated });
          },
        })
        .then(
          (stop) => {
            if (live) cancel = stop;
            else stop();
          },
          async (error: unknown) => {
            // Matching nothing at all still fails if it is the pattern that is wrong.
            const validPattern = await platform.matchSearchLabels(query, []).then(
              () => true,
              () => false,
            );
            if (!live) return;
            setStatus(
              validPattern ? { kind: "failed", reason: reasonOf(error) } : { kind: "invalid" },
            );
          },
        );
    }, debounceMs);
    return () => {
      live = false;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      cancel?.();
    };
  }, [platform, folder, query]);

  const names = files.filter((file) => file.nameMatches);
  const bodies = files.filter((file) => file.lines.length > 0);
  const lineCount = bodies.reduce((sum, { lines }) => sum + lines.length, 0);
  const headingCount = editor ? headings.matches.length : 0;
  const { limit, more } = useBatches(names.length + headingCount + lineCount, { list: query });

  const invalid = status.kind === "invalid" || headings.status === "invalid";
  const searching = status.kind === "searching" || headings.status === "searching";
  let notice = "";
  if (invalid) notice = t("find.invalid");
  else if (status.kind === "failed") notice = t("search.failed", { reason: status.reason });
  else if (searching) notice = t("search.searching");
  else if (folder === null) notice = t("search.noFolder");
  else if (pattern && !files.length && !headings.matches.length) notice = t("find.noResults");

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (isComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = results.current?.querySelectorAll("button");
    if (!buttons?.length) return;
    const current = Array.from(buttons).indexOf(event.target as HTMLButtonElement);
    if (current < 0 && event.target !== field.current) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? current + 1 : Math.max(0, current) - 1;
    buttons[(next + buttons.length) % buttons.length]?.focus();
  }

  return (
    <Pane
      element="search"
      title={t("search.label")}
      width="w-72"
      onKeyDown={onKeyDown}
      actions={
        <IconButton label={t("search.close")} className="size-6" onClick={onClose}>
          <Icon name="close" size={14} />
        </IconButton>
      }
    >
      <div className="flex flex-col gap-1.5 border-b border-(--mint-line) p-2">
        <input
          ref={field}
          type="text"
          aria-label={t("search.label")}
          placeholder={t("find.label")}
          aria-invalid={invalid}
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          className="mint-field w-full aria-invalid:border-(--mint-error-fg)"
        />
        <MatchOptions value={options} onChange={setOptions} />
        <output
          aria-live="polite"
          className={`mint-hint px-1 ${
            invalid || status.kind === "failed" ? "text-(--mint-error-fg)" : ""
          }`}
        >
          {notice}
        </output>
      </div>
      <div ref={results} className="mint-scroll min-h-0 flex-1 overflow-auto py-1.5">
        {names.length > 0 && (
          <ResultGroup label={t("search.names")}>
            {names.slice(0, limit).map(({ path }) => (
              <li key={path}>
                <button
                  type="button"
                  title={path}
                  className={resultClass}
                  onClick={() => onOpenDocument(path)}
                >
                  {relativePath(folder ?? "", path)}
                </button>
              </li>
            ))}
          </ResultGroup>
        )}
        {editor && headingCount > 0 && limit > names.length && (
          <ResultGroup label={t("search.headings")} detail={documentName}>
            {headings.matches.slice(0, limit - names.length).map((heading) => (
              <li key={heading.index}>
                <button
                  type="button"
                  className={resultClass}
                  title={heading.text}
                  onClick={() => editor.goToHeading(heading.index)}
                >
                  <span className="mr-2 text-xs text-(--mint-muted)">H{heading.level}</span>
                  {heading.text}
                </button>
              </li>
            ))}
          </ResultGroup>
        )}
        {bodies.length > 0 && limit > names.length + headingCount && (
          <ResultGroup label={t("search.body")} detail={bodySummary(t, bodies)}>
            {firstLines(bodies, limit - names.length - headingCount).map((file) => (
              <FileResults
                key={file.path}
                file={file}
                label={relativePath(folder ?? "", file.path)}
                onChoose={(line, [from, to]) =>
                  onOpenDocument(file.path, {
                    line: line.line,
                    text: line.text,
                    offset: line.offset,
                    from,
                    to,
                  })
                }
              />
            ))}
          </ResultGroup>
        )}
        {more}
      </div>
      {status.kind === "done" && status.truncated && (
        <p className="mint-hint border-t border-(--mint-line) px-3 py-1.5">
          {t("search.truncated", { count: maxLines.toLocaleString() })}
        </p>
      )}
    </Pane>
  );
}

/** The first `count` matching lines, in the files they were found in. */
function firstLines(files: readonly FileMatches[], count: number): readonly FileMatches[] {
  const shown: FileMatches[] = [];
  let left = count;
  for (const file of files) {
    if (left <= 0) break;
    shown.push(file.lines.length > left ? { ...file, lines: file.lines.slice(0, left) } : file);
    left -= file.lines.length;
  }
  return shown;
}

function bodySummary(t: Translate, files: readonly FileMatches[]): string {
  const matches = files.reduce(
    (sum, f) => sum + f.lines.reduce((n, l) => n + l.ranges.length, 0),
    0,
  );
  const count = (key: "search.matches" | "search.documents", n: number) =>
    n === 1 ? t(`${key}.one`) : t(`${key}.other`, { count: String(n) });
  return t("search.summary", {
    matches: count("search.matches", matches),
    documents: count("search.documents", files.length),
  });
}

const resultClass = "mint-list-item block truncate text-[12.5px] leading-[22px]";

function ResultGroup({
  label,
  detail,
  children,
}: {
  readonly label: string;
  readonly detail?: string | null;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={label} className="pb-2">
      <h2 className="mint-pane-title px-3">{label}</h2>
      {detail && <p className="mint-hint px-3">{detail}</p>}
      <ul className="px-1 pt-0.5">{children}</ul>
    </section>
  );
}

function FileResults(props: {
  readonly file: FileMatches;
  readonly label: string;
  readonly onChoose: (line: LineMatch, range: readonly [number, number]) => void;
}) {
  const { file, label, onChoose } = props;
  const slash = lastSeparator(label);
  return (
    <li data-file={label.replaceAll("\\", "/")}>
      <div
        className="flex items-baseline gap-1.5 px-2 pt-1.5 pb-0.5 text-[12.5px]"
        title={file.path}
      >
        <span className="shrink-0 font-medium">{label.slice(slash + 1)}</span>
        {slash > 0 && (
          <span className="truncate text-xs text-(--mint-muted)">{label.slice(0, slash)}</span>
        )}
      </div>
      <ul>
        {file.lines.map((line) => (
          <li key={line.line}>
            <button
              type="button"
              onClick={() => line.ranges[0] && onChoose(line, line.ranges[0])}
              className={resultClass}
            >
              <span className="mr-2 text-xs text-(--mint-muted) tabular-nums">{line.line}</span>
              <Snippet line={line} />
            </button>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Characters of context shown before the first match of a long line. */
const leadingContext = 24;

/** The line around its first match, with the matches emphasised. */
function Snippet({ line }: { readonly line: LineMatch }) {
  const { text, ranges } = line;
  const lineStart = text.charCodeAt(0) === 0xfeff ? 1 : 0; // skip a byte order mark
  let start = lineStart;
  const first = ranges[0]?.[0] ?? 0;
  if (first - start > leadingContext) start = first - leadingContext;
  while (start < first && /\s/.test(text.charAt(start))) start++;
  const parts: ReactNode[] = [];
  if (start > lineStart) parts.push("…");
  let at = start;
  for (const [from, to] of ranges) {
    if (to <= at) continue;
    const begin = Math.max(from, at);
    if (begin > at) parts.push(text.slice(at, begin));
    parts.push(
      <mark key={begin} className="rounded-sm bg-(--mint-accent-soft) font-medium text-(--mint-fg)">
        {text.slice(begin, to)}
      </mark>,
    );
    at = to;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
