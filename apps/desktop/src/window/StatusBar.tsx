import type { EditorMode, WordCount } from "@mint/editor";
import { useSyncExternalStore } from "react";
import { useT } from "../i18n/index.ts";
import { useTabStore } from "../tabs/context.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Icon } from "../ui/Icon.tsx";

const statusButton =
  "rounded-(--mint-radius-s) px-1.5 py-0.5 hover:bg-(--mint-hover) hover:text-(--mint-fg) focus-visible:outline-2 focus-visible:outline-(--mint-accent) aria-expanded:bg-(--mint-accent-soft) aria-expanded:text-(--mint-fg)";
const readout = "px-1.5 py-0.5 tabular-nums";

/** The line under the editor: the active document's name, word count, mode and save state. */
export function StatusBar(props: {
  readonly tab: Tab;
  readonly name: string;
  readonly openHistory: () => void;
  readonly addAnnotation: () => void;
  readonly toggleAnnotations: () => void;
  readonly annotationsOpen: boolean;
  readonly mode: EditorMode;
  readonly wordCount: WordCount | null;
}) {
  const t = useT();
  const { tab, name, mode, wordCount } = props;
  const store = useTabStore();
  const review = tab.document.review;
  const changes = useSyncExternalStore(review.subscribe, review.getSnapshot);
  return (
    <>
      {changes && (
        <section
          aria-label={t("review.heading")}
          className="mint-scroll max-h-48 overflow-auto border-t border-(--mint-border) bg-(--mint-surface) px-4 py-2 text-[13px]"
        >
          <h2 className="mint-group-title ps-0">{t("review.heading")}</h2>
          {changes.length === 0 && <p className="mint-hint">{t("review.empty")}</p>}
          {changes.map((change) => (
            <div key={change.from} className="flex items-baseline gap-1.5 py-0.5">
              <button
                type="button"
                className="mint-link me-1 shrink-0 text-xs text-(--mint-muted) tabular-nums"
                onClick={() => {
                  const editor = store.editor(tab.id);
                  editor?.setSelection({
                    anchor: change.from,
                    head: change.to,
                    scrollIntoView: true,
                  });
                  editor?.focus();
                }}
              >
                {t("review.location", { line: String(change.line), column: String(change.column) })}
              </button>
              <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                {change.before && (
                  <del className="rounded-xs bg-(--mint-diff-removed-bg)">{change.before}</del>
                )}
                {change.after && (
                  <ins className="rounded-xs bg-(--mint-diff-added-bg) no-underline">
                    {change.after}
                  </ins>
                )}
              </div>
              <button
                type="button"
                className="mint-btn mint-btn-ghost mint-btn-accept mint-btn-sm"
                onClick={() => review.accept(change)}
              >
                <Icon name="check" size={13} />
                {t("review.accept")}
              </button>
              <button
                type="button"
                className="mint-btn mint-btn-ghost mint-btn-danger mint-btn-sm"
                onClick={() => {
                  const editor = store.editor(tab.id);
                  if (editor) review.reject(change, editor);
                }}
              >
                <Icon name="close" size={13} />
                {t("review.reject")}
              </button>
            </div>
          ))}
        </section>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-x-4 border-t border-(--mint-border) px-2.5 py-0.5 text-xs text-(--mint-muted)">
        <span title={tab.path ?? undefined} className="px-1.5 py-0.5">
          {name}
        </span>
        <span className="flex flex-wrap items-center gap-x-1">
          <button
            type="button"
            className={statusButton}
            onMouseDown={(event) => event.preventDefault()}
            onClick={props.addAnnotation}
          >
            {t("command.edit.addAnnotation")}
          </button>
          <button
            type="button"
            className={statusButton}
            aria-expanded={props.annotationsOpen}
            onClick={props.toggleAnnotations}
          >
            {t("command.view.annotations")}
          </button>
          <button
            type="button"
            className={statusButton}
            onClick={() => {
              if (changes) review.stop();
              else review.start();
              store.editor(tab.id)?.focus();
            }}
          >
            {t(changes ? (changes.length ? "review.keepAndStop" : "review.stop") : "review.start")}
          </button>
          {wordCount && <WordCountStatus count={wordCount} />}
          <span className={readout}>
            {t(mode === "source" ? "status.mode.source" : "status.mode.livePreview")}
          </span>
          {tab.path ? (
            <button
              type="button"
              title={t("command.file.history")}
              aria-label={t("command.file.history")}
              className={statusButton}
              onClick={props.openHistory}
            >
              {t(tab.dirty ? "status.unsaved" : "status.saved")}
            </button>
          ) : (
            <span className={readout}>{t(tab.dirty ? "status.unsaved" : "status.saved")}</span>
          )}
        </span>
      </footer>
    </>
  );
}

/** Words, characters and reading time of the active document; Chinese counts per character. */
function WordCountStatus({ count }: { readonly count: WordCount }) {
  const t = useT();
  const plural = (key: "status.words" | "status.characters", n: number) =>
    n === 1 ? t(`${key}.one`) : t(`${key}.other`, { count: String(n) });
  return (
    <>
      <span className={readout}>{plural("status.words", count.words)}</span>
      <span className={readout}>{plural("status.characters", count.characters)}</span>
      <span className={readout}>
        {t("status.readingTime", { minutes: String(count.readingMinutes) })}
      </span>
    </>
  );
}
