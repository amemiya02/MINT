import type { MintEditor, WordCount } from "@mint/editor";
import { type ReactNode, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { CommandId } from "../commands.ts";
import { useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { useShortcut } from "../settings/useSettings.ts";
import { useTabStore } from "../tabs/context.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Button } from "../ui/controls.tsx";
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
  readonly annotationsOpen: boolean;
  readonly run: (id: CommandId) => void;
  readonly editor: MintEditor | null;
  /** Readouts contributed by enabled plugins (e.g. writing statistics). */
  readonly plugins?: ReactNode;
}) {
  const t = useT();
  const { tab, name, editor, run } = props;
  const mode = editor?.getMode() ?? "livePreview";
  const saved = t(tab.dirty ? "status.unsaved" : "status.saved");
  const store = useTabStore();
  const review = tab.document.review;
  const changes = useSyncExternalStore(review.subscribe, review.getSnapshot);
  const askShortcut = useShortcut("edit.askAI");
  const trackChanges = t(
    changes ? (changes.length ? "review.keepAndStop" : "review.stop") : "review.start",
  );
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
              <Button
                className="mint-btn-ghost mint-btn-accept mint-btn-sm"
                onClick={() => review.accept(change)}
              >
                <Icon name="check" size={13} />
                {t("review.accept")}
              </Button>
              <Button
                className="mint-btn-ghost mint-btn-danger mint-btn-sm"
                onClick={() => {
                  const editor = store.editor(tab.id);
                  if (editor) review.reject(change, editor);
                }}
              >
                <Icon name="close" size={13} />
                {t("review.reject")}
              </Button>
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
              className={`${statusButton} min-w-0`}
              onClick={() => run("file.history")}
            >
              <SaveDot dirty={tab.dirty} />
              <span className="truncate">{saved}</span>
            </button>
          ) : (
            <span className={`${readout} min-w-0`} title={name}>
              <SaveDot dirty={tab.dirty} />
              <span className="truncate">{saved}</span>
            </span>
          )}
          <span className="mint-divider" aria-hidden="true" />
          <span className={`${readout} mint-statusbar-mode`}>
            {t(mode === "source" ? "status.mode.source" : "status.mode.livePreview")}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-x-0.5">
          {editor && <WordCountStatus key={tab.id} editor={editor} />}
          {props.plugins}
          <span className="mint-divider" aria-hidden="true" />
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
            onClick={() => run("edit.askAI")}
          >
            <Icon name="textCursor" size={14} className="text-(--mint-accent)" />
            <span className="mint-statusbar-label">{t("status.ai")}</span>
          </button>
          <span className="mint-divider" aria-hidden="true" />
          <button
            type="button"
            className={`${statusButton} mint-statusbar-icon`}
            title={t("command.edit.addAnnotation")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run("edit.addAnnotation")}
          >
            <Icon name="commentPlus" size={14} />
            {/* Named by text, not aria-label, so text-based lookups (native smoke) still match. */}
            <span className="sr-only">{t("command.edit.addAnnotation")}</span>
          </button>
          <button
            type="button"
            className={statusButton}
            title={t("command.view.annotations")}
            aria-expanded={props.annotationsOpen}
            onClick={() => run("view.annotations")}
          >
            <Icon name="comment" size={14} />
            <span className="mint-statusbar-label">{t("command.view.annotations")}</span>
          </button>
          <button
            type="button"
            className={statusButton}
            title={trackChanges}
            aria-pressed={!!changes}
            onClick={() => {
              if (changes) review.stop();
              else review.start();
              store.editor(tab.id)?.focus();
            }}
          >
            <Icon name="revisions" size={14} />
            <span className="mint-statusbar-label">{trackChanges}</span>
          </button>
        </span>
      </footer>
    </>
  );
}

/** Words, characters and reading time of the active document; Chinese counts per character. */
function WordCountStatus({ editor }: { readonly editor: MintEditor }) {
  const t = useT();
  // Kept here so that a new count redraws this readout and nothing else.
  const [count, setCount] = useState<WordCount | null>(null);
  // Before the first paint, so a count that is known does not blink on switching tabs.
  useLayoutEffect(() => editor.watchWordCount(setCount), [editor]);
  if (!count) return null;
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
