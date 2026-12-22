import type { FindQuery, FindStatus, MintEditor } from "@mint/editor";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { isComposing } from "../ui/composing.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { IconButton } from "../ui/IconButton.tsx";
import { MatchOptions, plainMatching } from "../ui/MatchOptions.tsx";

export type FindMode = "find" | "replace";

interface FindBarProps {
  readonly mode: FindMode;
  /** Changes every time find or replace is invoked, so the bar refocuses its field. */
  readonly request: number;
  /** Key of the editor being searched (the active tab); the query follows it across tabs. */
  readonly editorKey: number | null;
  readonly getEditor: () => MintEditor | null;
  readonly onClose: () => void;
}

const noStatus: FindStatus = { total: 0, current: 0, valid: false };

/** Find and replace in the active document. Matching runs in the editor core on the Markdown source. */
export function FindBar({ mode, request, editorKey, getEditor, onClose }: FindBarProps) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [replace, setReplace] = useState("");
  const [options, setOptions] = useState(plainMatching);
  const [status, setStatus] = useState<FindStatus>(noStatus);
  const searchField = useRef<HTMLInputElement>(null);
  const getEditorRef = useRef(getEditor);
  getEditorRef.current = getEditor;

  // Each invocation focuses the find field, seeded with the selected text if it is a single line.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per invocation.
  useEffect(() => {
    const editor = getEditorRef.current();
    if (editor) {
      const { anchor, head } = editor.getSelection();
      const selected = editor.getText().slice(Math.min(anchor, head), Math.max(anchor, head));
      if (selected && !/[\r\n]/.test(selected)) setSearch(selected);
    }
    searchField.current?.focus();
    searchField.current?.select();
  }, [request]);

  // Show the matches in the active document. Coming to another tab must not move its cursor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: editorKey re-applies the query to a newly active tab.
  useEffect(() => {
    const editor = getEditorRef.current();
    if (!editor) return;
    const query: FindQuery = { search, replace, ...options };
    editor.execute("setFindQuery", search ? query : null);
    setStatus(editor.getFindStatus());
  }, [search, replace, options, editorKey]);

  // Changing what is searched for goes to the first match from where the selection starts.
  const searched = useRef({ search, options });
  useEffect(() => {
    if (searched.current.search === search && searched.current.options === options) return;
    searched.current = { search, options };
    const editor = getEditorRef.current();
    if (!editor || !search) return;
    const { anchor, head } = editor.getSelection();
    editor.setSelection({ anchor: Math.min(anchor, head) });
    editor.execute("findNext");
    setStatus(editor.getFindStatus());
  }, [search, options]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resubscribe when the active tab changes.
  useEffect(() => {
    const editor = getEditorRef.current();
    if (!editor) return;
    setStatus(editor.getFindStatus());
    return editor.subscribe(() => setStatus(editor.getFindStatus()));
  }, [editorKey]);

  // Clear highlights from whichever editor was searched when the bar closes or the tab changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cleanup is keyed on the active tab.
  useEffect(() => {
    const editor = getEditorRef.current();
    return () => {
      editor?.execute("setFindQuery", null);
    };
  }, [editorKey]);

  function run(command: "findNext" | "findPrevious" | "replaceNext" | "replaceAll") {
    const editor = getEditor();
    if (!editor) return;
    editor.execute(command);
    setStatus(editor.getFindStatus());
  }

  function close() {
    onClose();
    getEditor()?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || isComposing(event)) return;
    event.preventDefault();
    run(event.shiftKey ? "findPrevious" : "findNext");
  }

  function onReplaceKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || isComposing(event)) return;
    event.preventDefault();
    run(event.metaKey || event.ctrlKey ? "replaceAll" : "replaceNext");
  }

  const message = !search
    ? ""
    : !status.valid
      ? t("find.invalid")
      : status.total === 0
        ? t("find.noResults")
        : t("find.count", { current: String(status.current), total: String(status.total) });

  return (
    <search
      aria-label={t("find.label")}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-1.5 border-b border-(--mint-line) bg-(--mint-surface) px-3 py-2 text-[13px]"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative">
          <Icon
            name="search"
            size={14}
            className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-(--mint-muted)"
          />
          <input
            ref={searchField}
            type="text"
            aria-label={t("find.label")}
            placeholder={t("find.label")}
            aria-invalid={search !== "" && !status.valid}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={onSearchKeyDown}
            spellCheck={false}
            className="mint-field w-64 bg-(--mint-bg) ps-8 aria-invalid:border-(--mint-error-fg)"
          />
        </div>
        <div className="rounded-(--mint-radius-s) border border-(--mint-line) bg-(--mint-bg) p-0.5">
          <MatchOptions value={options} onChange={setOptions} />
        </div>
        <output aria-live="polite" className="mint-hint min-w-20 px-1.5 tabular-nums">
          {message}
        </output>
        <div className="ml-auto flex items-center gap-0.5">
          <IconButton label={t("find.previous")} onClick={() => run("findPrevious")}>
            <Icon name="arrowUp" />
          </IconButton>
          <IconButton label={t("find.next")} onClick={() => run("findNext")}>
            <Icon name="arrowUp" className="rotate-180" />
          </IconButton>
          <IconButton label={t("find.close")} onClick={close}>
            <Icon name="close" />
          </IconButton>
        </div>
      </div>
      {mode === "replace" && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            aria-label={t("find.replaceWith")}
            placeholder={t("find.replaceWith")}
            value={replace}
            onChange={(e) => setReplace(e.target.value)}
            onKeyDown={onReplaceKeyDown}
            spellCheck={false}
            className="mint-field w-64 bg-(--mint-bg)"
          />
          {(["replaceNext", "replaceAll"] as const).map((command) => (
            <Button key={command} onClick={() => run(command)} disabled={status.total === 0}>
              {t(command === "replaceNext" ? "find.replace" : "find.replaceAll")}
            </Button>
          ))}
        </div>
      )}
    </search>
  );
}
