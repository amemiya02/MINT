import type { MintEditor } from "@mint/editor";
import { useEffect, useId, useMemo, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";
import { materialLabel } from "./material-display.ts";
import { usableMaterialText } from "./material-source.ts";
import {
  type AffectedStatement,
  SourceVerification,
  type VerificationRecipient,
} from "./SourceVerification.tsx";
import { compareSource, readSourceRevision, sentSource } from "./source-comparison.ts";
import type { SourceExcerpt, SourcePassage } from "./source-passages.ts";
import { MaterialPreview } from "./TaskContext.tsx";
import type { NamedMaterial, TaskContext } from "./writing-sender.ts";
import { mapReviewRanges } from "./writing-tasks.ts";

const quote =
  "mint-scroll max-h-24 overflow-auto border-s-2 border-(--mint-accent) ps-2.5 whitespace-pre-wrap";

function citationText(text: string) {
  return text
    .replace(/\r\n|\r|\n/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>|~&$^=]/g, "\\$&");
}

function locate(passage: SourcePassage, live: string, mapper: ReturnType<typeof mapReviewRanges>) {
  const range = mapper.range({
    from: passage.from,
    to: passage.from + passage.claim.length,
    located: true,
  });
  if (range.located && live.slice(range.from, range.to) === passage.claim) return range;
}

export function SourcePassageReview({
  draft,
  passages,
  editor,
  context,
  platform,
  recipients,
  originalRecipient,
}: {
  readonly draft: string;
  readonly passages: readonly SourcePassage[];
  readonly editor?: MintEditor | null;
  readonly context?: TaskContext;
  readonly platform: Platform;
  readonly recipients: readonly VerificationRecipient[];
  readonly originalRecipient: string;
}) {
  const t = useT();
  const detailId = useId();
  const [selected, setSelected] = useState<SourcePassage | null>(null);
  const [citationStatus, setCitationStatus] = useState<MessageKey | null>(null);
  const [revisions, setRevisions] = useState<ReadonlyMap<NamedMaterial | SourceExcerpt, string>>(
    () => new Map(),
  );
  const [reading, setReading] = useState<SourceExcerpt | null>(null);
  const [readError, setReadError] = useState<SourceExcerpt | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [disk, setDisk] = useState<{
    generation: number;
    files: ReadonlyMap<string, string | null>;
  }>();
  const sourcePaths = useMemo(
    () =>
      new Set(
        passages.flatMap(({ excerpts }) =>
          excerpts.flatMap(({ sourceFile }) => (sourceFile ? [sourceFile.path] : [])),
        ),
      ),
    [passages],
  );
  useEffect(() => {
    if (sourcePaths.size === 0) return;
    let current = true;
    void Promise.all(
      [...sourcePaths].map(async (path) => {
        try {
          const text = await platform.readTextFile(path);
          return [path, usableMaterialText(text, { allowBlank: true }) ? text : null] as const;
        } catch {
          return [path, null] as const;
        }
      }),
    ).then((files) => {
      if (current) setDisk({ generation: refresh, files: new Map(files) });
    });
    return () => {
      current = false;
    };
  }, [platform, refresh, sourcePaths]);
  const [live, setLive] = useState(() => editor?.getText() ?? draft);
  useEffect(() => {
    setLive(editor?.getText() ?? draft);
    return editor?.subscribe(({ type }) => {
      if (type === "change") setLive(editor.getText());
    });
  }, [draft, editor]);

  const comparisons = useMemo(() => {
    const current = new Map<SourceExcerpt, string>();
    const files = disk?.generation === refresh ? disk.files : undefined;
    if (revisions.size === 0 && !files) return current;
    for (const { excerpts } of passages) {
      for (const excerpt of excerpts) {
        if (excerpt.imageId) continue;
        const sent = sentSource(excerpt, context);
        const revision =
          revisions.get(sent ?? excerpt) ??
          (excerpt.sourceFile ? files?.get(excerpt.sourceFile.path) : undefined);
        if (revision != null) {
          current.set(excerpt, compareSource(excerpt, revision, sent?.text));
        }
      }
    }
    return current;
  }, [context, disk, passages, refresh, revisions]);
  const statements = useMemo(() => {
    const result: AffectedStatement[] = [];
    if (!comparisons.size) return result;
    const mapper = mapReviewRanges(draft, live);
    for (const passage of passages) {
      const evidence = passage.excerpts.flatMap((excerpt) => {
        const revised = comparisons.get(excerpt);
        return revised === undefined || revised === excerpt.quote
          ? []
          : [{ source: materialLabel(excerpt, t), original: excerpt.quote, revised }];
      });
      if (evidence.length && locate(passage, live, mapper))
        result.push({ id: result.length + 1, claim: passage.claim, evidence });
    }
    return result;
  }, [comparisons, draft, live, passages, t]);

  async function chooseRevision(excerpt: SourceExcerpt) {
    if (reading) return;
    setReading(excerpt);
    setReadError(null);
    try {
      const file = await platform.pickFile(
        excerpt.range?.kind === "pdf" && excerpt.format === "extractedText"
          ? ".pdf,application/pdf"
          : ".md,.markdown,.txt,.csv,.tsv,.json,text/*",
      );
      if (!file) return;
      const text = await readSourceRevision(file, excerpt);
      const key = sentSource(excerpt, context) ?? excerpt;
      setRevisions((previous) => new Map(previous).set(key, text));
    } catch {
      setReadError(excerpt);
    } finally {
      setReading(null);
    }
  }

  function reveal(passage: SourcePassage) {
    setCitationStatus(null);
    setSelected(selected === passage ? null : passage);
    if (!editor || selected === passage) return;
    const live = editor.getText();
    const range = locate(passage, live, mapReviewRanges(draft, live));
    if (range) editor.setSelection({ anchor: range.from, head: range.to, scrollIntoView: true });
  }

  function cite(passage: SourcePassage) {
    if (!editor) return;
    const live = editor.getText();
    const range = locate(passage, live, mapReviewRanges(draft, live));
    if (!range) {
      setCitationStatus("sources.claimChanged");
      return;
    }
    if (/^\[\^mint-source-\d+\]/i.test(live.slice(range.to))) {
      setCitationStatus("sources.citationExists");
      return;
    }
    const ids = new Set([...live.matchAll(/\[\^mint-source-(\d+)\]/gi)].map((match) => match[1]));
    let number = 1;
    while (ids.has(String(number))) number++;
    const reference = `[^mint-source-${number}]`;
    const notes = passage.excerpts.map((excerpt) =>
      excerpt.imageId
        ? citationText(materialLabel(excerpt, t))
        : t("sources.citationEntry", {
            name: citationText(materialLabel(excerpt, t)),
            line: String(excerpt.line),
            quote: citationText(excerpt.quote),
          }),
    );
    const eol = /\r\n|\n|\r/.exec(live)?.[0] ?? "\n";
    const definition = `${eol}${eol}${reference}: ${notes.join(" ")}${eol}`;
    const end = live.length;
    const inline = { from: range.to, to: range.to, text: reference };
    const replacements = [inline];
    if (range.to === end) inline.text += definition;
    else replacements.push({ from: end, to: end, text: definition });
    editor.replaceRanges(replacements, { lineEndings: "preserve" });
    setCitationStatus("sources.citationInserted");
  }

  return (
    <section aria-label={t("sources.review")} className="space-y-2 text-[13px]">
      <h3 className="flex items-center gap-1.5 font-medium">
        <Icon name="book" size={14} className="shrink-0 text-(--mint-muted)" />
        {t("sources.review")}
      </h3>
      <ul className="mint-scroll max-h-24 space-y-1 overflow-auto">
        {passages.map((passage) => (
          <li key={passage.from} className="leading-normal wrap-anywhere">
            {passage.excerpts.length ? (
              <button
                type="button"
                className="mint-link text-[13px] aria-expanded:font-medium"
                aria-controls={detailId}
                aria-expanded={selected === passage}
                onClick={() => reveal(passage)}
              >
                {passage.claim}
              </button>
            ) : (
              <>
                {passage.claim}{" "}
                <span className="mint-badge mint-badge-warn align-middle">
                  {t("sources.unverified")}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {selected && (
        <section id={detailId} aria-label={t("sources.excerpt")} className="mint-panel space-y-3">
          {selected.excerpts.map((excerpt, index) => {
            const revised = comparisons.get(excerpt);
            const image = excerpt.imageId ? sentSource(excerpt, context) : undefined;
            if (image)
              return (
                <figure key={excerpt.imageId} className="space-y-1.5 wrap-anywhere">
                  <figcaption className="text-[12.5px] font-medium">
                    {materialLabel(excerpt, t)}
                  </figcaption>
                  <MaterialPreview material={image} />
                </figure>
              );
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: Excerpts stay in their original order.
              <figure key={index} className="space-y-1.5 wrap-anywhere">
                <figcaption className="mint-hint">
                  <strong className="font-medium text-(--mint-fg)">
                    {materialLabel(excerpt, t)}
                  </strong>{" "}
                  · {t("sources.line", { line: String(excerpt.line) })}
                </figcaption>
                <blockquote className={quote}>{excerpt.quote}</blockquote>
                <div className="flex flex-wrap gap-1.5">
                  {excerpt.sourceFile && (
                    <button
                      type="button"
                      className="mint-btn mint-btn-sm"
                      disabled={reading !== null || disk?.generation !== refresh}
                      onClick={() => {
                        setRevisions((previous) => {
                          const next = new Map(previous);
                          next.delete(sentSource(excerpt, context) ?? excerpt);
                          return next;
                        });
                        setRefresh((count) => count + 1);
                      }}
                    >
                      {t("sources.readCurrent")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="mint-btn mint-btn-sm"
                    disabled={reading !== null}
                    onClick={() => void chooseRevision(excerpt)}
                  >
                    {t("sources.chooseRevision")}
                  </button>
                </div>
                {readError === excerpt && (
                  <p role="alert" className="mint-notice mint-notice-error">
                    {t("sources.unreadable")}
                  </p>
                )}
                {excerpt.sourceFile &&
                  disk?.generation === refresh &&
                  disk.files.get(excerpt.sourceFile.path) === null &&
                  revised === undefined && (
                    <p className="mint-notice mint-notice-warn">
                      {t("sources.currentUnavailable")}
                    </p>
                  )}
                {revised !== undefined && (
                  <section aria-label={t("sources.comparison")} className="space-y-1">
                    <p className="mint-label">{t("sources.revisedExcerpt")}</p>
                    {revised === excerpt.quote ? (
                      <p className="mint-hint">{t("sources.unchanged")}</p>
                    ) : revised ? (
                      <blockquote className={quote}>{revised}</blockquote>
                    ) : (
                      <p className="mint-hint">{t("sources.removed")}</p>
                    )}
                  </section>
                )}
              </figure>
            );
          })}
          {editor && (
            <button type="button" className="mint-btn mint-btn-sm" onClick={() => cite(selected)}>
              <Icon name="plus" size={13} />
              {t(
                selected.excerpts.some((excerpt) => {
                  const revised = comparisons.get(excerpt);
                  return revised !== undefined && revised !== excerpt.quote;
                })
                  ? "sources.insertOriginalCitation"
                  : "sources.insertCitation",
              )}
            </button>
          )}
          {citationStatus && (
            <p role="status" className="mint-hint">
              {t(citationStatus)}
            </p>
          )}
        </section>
      )}
      {!!statements.length && (
        <SourceVerification
          key={JSON.stringify(statements)}
          statements={statements}
          recipients={recipients}
          originalRecipient={originalRecipient}
        />
      )}
    </section>
  );
}
