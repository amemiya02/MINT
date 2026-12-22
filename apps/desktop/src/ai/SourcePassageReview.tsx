import { useId, useMemo, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { MaterialPreview } from "./MaterialDisclosureList.tsx";
import { materialLabel } from "./material-display.ts";
import { usableMaterialText } from "./material-source.ts";
import { useSession } from "./panel/session-context.ts";
import { useDraft } from "./panel/useDraft.ts";
import { type AffectedStatement, SourceVerification } from "./SourceVerification.tsx";
import { mapReviewRanges } from "./session/review-ranges.ts";
import type { Turn } from "./session/suggestion-ledger.ts";
import { compareSource, readSourceRevision, sentSource } from "./source-comparison.ts";
import type { SourceExcerpt, SourcePassage } from "./source-passages.ts";
import { useAction } from "./useAction.ts";
import { useLoaded } from "./useLoaded.ts";
import type { NamedMaterial } from "./writing-sender.ts";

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

/** The sources a drafted text relies on, and whether they still say the same. */
export function SourcePassageReview({
  turn: { reply: draft, context, recipientId, direct },
  passages,
}: {
  readonly turn: Turn;
  readonly passages: readonly SourcePassage[];
}) {
  const t = useT();
  const platform = usePlatform();
  const { editor } = useSession().session.origin;
  const detailId = useId();
  const [selected, setSelected] = useState<SourcePassage | null>(null);
  const [citationStatus, setCitationStatus] = useState<MessageKey | null>(null);
  const [revisions, setRevisions] = useState<ReadonlyMap<NamedMaterial | SourceExcerpt, string>>(
    () => new Map(),
  );
  const reading = useAction<SourceExcerpt>();
  const [refresh, setRefresh] = useState(0);
  const sourcePaths = useMemo(
    () =>
      new Set(
        passages.flatMap(({ excerpts }) =>
          excerpts.flatMap(({ sourceFile }) => (sourceFile ? [sourceFile.path] : [])),
        ),
      ),
    [passages],
  );
  const { value, loading: readingDisk } = useLoaded(
    () =>
      sourcePaths.size > 0 &&
      Promise.all(
        [...sourcePaths].map(async (path) => {
          const text = await platform.readTextFile(path).catch(() => null);
          const usable = text !== null && usableMaterialText(text, { allowBlank: true });
          return [path, usable ? text : null] as const;
        }),
      ).then((files): ReadonlyMap<string, string | null> => new Map(files)),
    [platform, refresh, sourcePaths],
  );
  const disk = readingDisk ? undefined : value;
  // Only a draft that went on the page can be followed there.
  const page = useDraft(editor);
  const live = direct ? page : draft;

  const comparisons = useMemo(() => {
    const current = new Map<SourceExcerpt, string>();
    if (revisions.size === 0 && !disk) return current;
    for (const { excerpts } of passages) {
      for (const excerpt of excerpts) {
        if (excerpt.imageId) continue;
        const sent = sentSource(excerpt, context);
        const revision =
          revisions.get(sent ?? excerpt) ??
          (excerpt.sourceFile ? disk?.get(excerpt.sourceFile.path) : undefined);
        if (revision != null) {
          current.set(excerpt, compareSource(excerpt, revision, sent?.text));
        }
      }
    }
    return current;
  }, [context, disk, passages, revisions]);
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
    const file = await platform.pickFile(
      excerpt.range?.kind === "pdf" && excerpt.format === "extractedText"
        ? ".pdf,application/pdf"
        : ".md,.markdown,.txt,.csv,.tsv,.json,text/*",
    );
    if (!file) return;
    const text = await readSourceRevision(file, excerpt);
    const key = sentSource(excerpt, context) ?? excerpt;
    setRevisions((previous) => new Map(previous).set(key, text));
  }

  function reveal(passage: SourcePassage) {
    setCitationStatus(null);
    setSelected(selected === passage ? null : passage);
    if (!direct || selected === passage) return;
    const range = locate(passage, live, mapReviewRanges(draft, live));
    if (range) editor.setSelection({ anchor: range.from, head: range.to, scrollIntoView: true });
  }

  function cite(passage: SourcePassage) {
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
                    <Button
                      className="mint-btn-sm"
                      disabled={reading.busy || readingDisk}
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
                    </Button>
                  )}
                  <Button
                    className="mint-btn-sm"
                    disabled={reading.busy}
                    onClick={() =>
                      void reading.run(
                        () => chooseRevision(excerpt),
                        () => excerpt,
                      )
                    }
                  >
                    {t("sources.chooseRevision")}
                  </Button>
                </div>
                {reading.problem === excerpt && <ErrorNotice message="sources.unreadable" />}
                {excerpt.sourceFile &&
                  disk?.get(excerpt.sourceFile.path) === null &&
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
          {direct && (
            <Button icon="plus" className="mint-btn-sm" onClick={() => cite(selected)}>
              {t(
                selected.excerpts.some((excerpt) => {
                  const revised = comparisons.get(excerpt);
                  return revised !== undefined && revised !== excerpt.quote;
                })
                  ? "sources.insertOriginalCitation"
                  : "sources.insertCitation",
              )}
            </Button>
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
          originalRecipient={recipientId}
        />
      )}
    </section>
  );
}
