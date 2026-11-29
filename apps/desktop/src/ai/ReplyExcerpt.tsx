import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { useTabStore, useTabsState } from "../tabs/context.ts";
import { tabName } from "../tabs/tab-name.ts";
import { ProposedSelectionEdit } from "./ProposedSelectionEdit.tsx";
import { applyWritingSelection, type WritingSelection } from "./writing-selection.ts";

/** Rows for the reply field: every line, with long lines counted as wrapped, between 4 and 14. */
function replyRows(reply: string) {
  const rows = reply
    .split("\n")
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 36)), 0);
  return Math.min(14, Math.max(4, rows));
}

export function ReplyExcerpt({
  reply,
  origin,
  originId,
  onUsed,
}: {
  readonly reply: string;
  readonly origin: WritingSelection;
  readonly originId: number;
  readonly onUsed?: () => void;
}) {
  const t = useT();
  const store = useTabStore();
  const { activeId, tabs } = useTabsState();
  const cursorTab = tabs.find((tab) => tab.id === activeId);
  const originTab = tabs.find((tab) => tab.id === originId);
  const replyField = useRef<HTMLTextAreaElement>(null);
  const [excerpt, setExcerpt] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [comparison, setComparison] = useState<{ current: string; excerpt: string } | null>(null);

  useEffect(() => {
    const field = replyField.current;
    if (!field) return;
    const select = () => setExcerpt(field.value.slice(field.selectionStart, field.selectionEnd));
    field.addEventListener("select", select);
    return () => field.removeEventListener("select", select);
  }, []);

  function insertAtCursor() {
    const current = store.getState();
    if (!cursorTab || current.activeId !== cursorTab.id) return;
    if (current.tabs.find((tab) => tab.id === cursorTab.id)?.external) return;
    const editor = store.editor(cursorTab.id);
    if (!editor) return;
    const { head } = editor.getSelection();
    editor.replaceRange({ from: head, to: head }, excerpt);
    editor.focus();
    onUsed?.();
  }

  async function replaceOriginal() {
    setReplacing(true);
    try {
      const fresh = await store.refreshDisk(originId);
      if (!replyField.current || store.editor(originId) !== origin.editor) return;
      const result = applyWritingSelection(origin, excerpt, fresh);
      if (result.status === "conflict") {
        setComparison({ current: result.current, excerpt });
      } else {
        setComparison(null);
        origin.editor.focus();
        onUsed?.();
      }
    } finally {
      setReplacing(false);
    }
  }

  return (
    <div className="space-y-2">
      {/* Sized to the reply (up to a limit) and set in the interface face, so it reads as an answer. */}
      <textarea
        ref={replyField}
        aria-label={t("writing.reply")}
        className="mint-field mint-scroll block max-h-80 w-full resize-y py-2 text-[13px] leading-relaxed text-(--mint-fg)"
        readOnly
        rows={replyRows(reply)}
        value={reply}
      />
      {!excerpt && <p className="mint-hint">{t("writing.reply.selectHint")}</p>}
      <div className="flex flex-wrap gap-1.5">
        {cursorTab && (
          <button
            type="button"
            className="mint-btn mint-btn-sm"
            title={cursorTab.path ?? undefined}
            disabled={!excerpt || replacing || !!cursorTab.external}
            onClick={insertAtCursor}
          >
            {t("writing.reply.insert", { name: tabName(t, cursorTab) })}
          </button>
        )}
        {originTab && (
          <button
            type="button"
            className="mint-btn mint-btn-sm"
            title={originTab.path ?? undefined}
            disabled={!excerpt || replacing}
            onClick={() => void replaceOriginal()}
          >
            {t("writing.reply.replace", { name: tabName(t, originTab) })}
          </button>
        )}
        <button
          type="button"
          className="mint-btn mint-btn-sm"
          disabled={!excerpt || replacing}
          onClick={() => {
            store.restoreDocument(null, excerpt);
            onUsed?.();
          }}
        >
          {t("writing.reply.newDraft")}
        </button>
      </div>
      {comparison && (
        <>
          <label className="flex items-center gap-1.5 text-[12.5px] text-(--mint-muted)">
            <input
              type="checkbox"
              className="mint-check"
              checked={showSource}
              onChange={(event) => setShowSource(event.target.checked)}
            />
            {t("writing.edit.source")}
          </label>
          <ProposedSelectionEdit
            before={origin.text}
            after={comparison.excerpt}
            current={comparison.current}
            label={t("writing.reply.compare")}
            source={showSource}
            status="preview"
            replyExcerpt
            onDiscard={() => setComparison(null)}
          />
        </>
      )}
    </div>
  );
}
