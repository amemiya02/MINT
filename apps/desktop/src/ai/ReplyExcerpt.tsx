import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { useTabStore, useTabsState } from "../tabs/context.ts";
import { tabName } from "../tabs/tab-name.ts";
import { Button, Checkbox } from "../ui/controls.tsx";
import { ProposedSelectionEdit } from "./ProposedSelectionEdit.tsx";
import { applyWritingSelection, type WritingSelection } from "./writing-selection.ts";

/** Rows for the reply field: every line, with long lines counted as wrapped, between 4 and 14. */
function replyRows(reply: string) {
  const rows = reply
    .split("\n")
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 36)), 0);
  return Math.min(14, Math.max(4, rows));
}

/** A reply of the model, and what the author can do with it or with the part they select. */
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
  const [replacing, setReplacing] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [comparison, setComparison] = useState<{ current: string; excerpt: string } | null>(null);
  // Said in words: the field stops showing its selection once the focus is elsewhere.
  const [partly, setPartly] = useState(false);
  useEffect(() => {
    // React's onSelect misses a selection made without the mouse or the keyboard.
    const read = () => {
      const field = replyField.current;
      if (field) setPartly(field.selectionStart < field.selectionEnd);
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, []);

  function chosen() {
    const field = replyField.current;
    // The field counts a line ending as one character, whatever the reply has there.
    return field?.value.slice(field.selectionStart, field.selectionEnd) || reply;
  }

  function insertAtCursor() {
    const current = store.getState();
    if (!cursorTab || current.activeId !== cursorTab.id) return;
    if (current.tabs.find((tab) => tab.id === cursorTab.id)?.external) return;
    const editor = store.editor(cursorTab.id);
    if (!editor) return;
    const { head } = editor.getSelection();
    editor.replaceRange({ from: head, to: head }, chosen());
    editor.focus();
    onUsed?.();
  }

  async function replaceOriginal() {
    const excerpt = chosen();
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
      <p className="mint-hint" role="status">
        {t(partly ? "writing.reply.partHint" : "writing.reply.selectHint")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {cursorTab && (
          <Button
            className="mint-btn-sm"
            title={cursorTab.path ?? undefined}
            disabled={replacing || !!cursorTab.external}
            onClick={insertAtCursor}
          >
            {t("writing.reply.insert", { name: tabName(t, cursorTab) })}
          </Button>
        )}
        {originTab && (
          <Button
            className="mint-btn-sm"
            title={originTab.path ?? undefined}
            disabled={replacing}
            onClick={() => void replaceOriginal()}
          >
            {t("writing.reply.replace", { name: tabName(t, originTab) })}
          </Button>
        )}
        <Button
          className="mint-btn-sm"
          disabled={replacing}
          onClick={() => {
            store.restoreDocument(null, chosen());
            onUsed?.();
          }}
        >
          {t("writing.reply.newDraft")}
        </Button>
      </div>
      {comparison && (
        <>
          <Checkbox
            className="text-[12.5px] text-(--mint-muted)"
            checked={showSource}
            onChange={setShowSource}
            label={t("writing.edit.source")}
          />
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
