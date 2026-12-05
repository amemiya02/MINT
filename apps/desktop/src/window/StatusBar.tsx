import type { EditorMode, WordCount } from "@mint/editor";
import { type ReactNode, useSyncExternalStore } from "react";
import { useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { useShortcut } from "../settings/useSettings.ts";
import { useTabStore } from "../tabs/context.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Icon } from "../ui/Icon.tsx";

const statusButton = "mint-statusbar-btn";
const readout = "mint-statusbar-readout";

/** A dot beside the save state: quiet when saved, accent while changes are pending. */
function SaveDot({ dirty }: { readonly dirty: boolean }) {
  return <span aria-hidden="true" className={`mint-save-dot ${dirty ? "is-dirty" : ""}`} />;
}

/**
 * The line under the editor. Left: save state (opens version history) and editor mode.
 * Right: counts, plugin readouts, Ask AI, then the annotation and track-changes switches.
 * The document's name is already in the tab and the window title, so it is not repeated.
 */
export function StatusBar(props: {
  readonly tab: Tab;
  readonly name: string;
  readonly openHistory: () => void;
  /** Ask AI about the selection, or about the document when nothing is selected. */
  readonly askAI: () => void;
  readonly addAnnotation: () => void;
  readonly toggleAnnotations: () => void;
  readonly annotationsOpen: boolean;
  readonly mode: EditorMode;
  readonly wordCount: WordCount | null;
  /** Readouts contributed by enabled plugins (e.g. writing statistics). */
  readonly plugins?: ReactNode;
}) {
  const t = useT();
  const { tab, name, mode, wordCount } = props;
  const store = useTabStore();
  const review = tab.document.review;
  const changes = useSyncExternalStore(review.subscribe, review.getSnapshot);
  const askShortcut = useShortcut("edit.askAI");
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
      <footer className="mint-statusbar">
        <span className="flex min-w-0 items-center gap-x-0.5">
          {tab.path ? (
            <button
              type="button"
              title={`${t("command.file.history")} · ${tab.path}`}
              aria-label={t("command.file.history")}
              className={statusButton}
              onClick={props.openHistory}
            >
              <SaveDot dirty={tab.dirty} />
              {t(tab.dirty ? "status.unsaved" : "status.saved")}
            </button>
          ) : (
            <span className={readout} title={name}>
              <SaveDot dirty={tab.dirty} />
              {t(tab.dirty ? "status.unsaved" : "status.saved")}
            </span>
          )}
          <span className="mint-statusbar-divider" aria-hidden="true" />
          <span className={readout}>
            {t(mode === "source" ? "status.mode.source" : "status.mode.livePreview")}
          </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-0.5">
          {wordCount && <WordCountStatus count={wordCount} />}
          {props.plugins}
          <span className="mint-statusbar-divider" aria-hidden="true" />
          {/* Always here, so Ask AI can be found without first selecting text. */}
          <button
            type="button"
            className={statusButton}
            title={
              askShortcut
                ? `${t("writing.ask")} (${formatAccelerator(askShortcut)})`
                : t("writing.ask")
            }
            aria-keyshortcuts={askShortcut ? ariaKeyShortcut(askShortcut) : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={props.askAI}
          >
            <Icon name="textCursor" size={14} className="text-(--mint-accent)" />
            {t("status.ai")}
          </button>
          <span className="mint-statusbar-divider" aria-hidden="true" />
          <button
            type="button"
            className={`${statusButton} mint-statusbar-icon`}
            title={t("command.edit.addAnnotation")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={props.addAnnotation}
          >
            <Icon name="commentPlus" size={14} />
            {/* Named by text, not aria-label, so text-based lookups (native smoke) still match. */}
            <span className="sr-only">{t("command.edit.addAnnotation")}</span>
          </button>
          <button
            type="button"
            className={statusButton}
            aria-expanded={props.annotationsOpen}
            onClick={props.toggleAnnotations}
          >
            <Icon name="comment" size={14} />
            {t("command.view.annotations")}
          </button>
          <button
            type="button"
            className={statusButton}
            aria-pressed={!!changes}
            onClick={() => {
              if (changes) review.stop();
              else review.start();
              store.editor(tab.id)?.focus();
            }}
          >
            <Icon name="revisions" size={14} />
            {t(changes ? (changes.length ? "review.keepAndStop" : "review.stop") : "review.start")}
          </button>
        </span>
      </footer>
    </>
  );
}

/** Words, characters and reading time of the active document; Chinese counts per character. */
function WordCountStatus({ count }: { readonly count: WordCount }) {
  const t = useT();
  const plural = (key: "status.words" | "status.characters", n: number) =>
    n === 1 ? t(`${key}.one`) : t(`${key}.other`, { count: n.toLocaleString() });
  const words = plural("status.words", count.words);
  const characters = plural("status.characters", count.characters);
  const reading = t("status.readingTime", { minutes: String(count.readingMinutes) });
  return (
    <span className={readout} title={`${words} · ${characters} · ${reading}`}>
      <span>{words}</span>
      <span className="mint-statusbar-secondary">{characters}</span>
      <span className="mint-statusbar-secondary">{reading}</span>
    </span>
  );
}
