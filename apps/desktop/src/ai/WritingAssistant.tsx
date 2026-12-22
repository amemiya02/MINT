import type { MintEditor } from "@mint/editor";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { useShortcut } from "../settings/useSettings.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Button, HoldKeyboard } from "../ui/controls.tsx";
import { WritingPanel } from "./panel/WritingPanel.tsx";
import { captureWritingSelection, type WritingSelection } from "./writing-selection.ts";
import type {
  SavedWritingTask,
  WritingTaskOpenRequest,
  WritingTaskOpenResult,
} from "./writing-tasks.ts";

export interface WritingAssistantRequest {
  readonly folder?: string;
}

export type WritingPlacement = "inline" | "sidebar" | null;

/** What the author asked for. Each request is a new object, so asking twice is two requests. */
export type PanelRequest =
  | {
      readonly kind: "ask";
      readonly ask: WritingAssistantRequest;
      readonly selection: WritingSelection;
    }
  | { readonly kind: "restore"; readonly restore: WritingTaskOpenRequest };

export interface WritingAssistantProps {
  readonly editor: MintEditor | null;
  readonly tab: Tab;
  readonly active: boolean;
  readonly folder: string | null;
  readonly askRequest: WritingAssistantRequest | null;
  readonly taskRestore: WritingTaskOpenRequest | null;
  readonly settingsOpen: boolean;
  readonly onAsk: () => void;
  readonly onTasks: () => void;
  readonly onOpenReview: (
    task: SavedWritingTask,
    returnToTab: number,
  ) => Promise<WritingTaskOpenResult>;
  readonly onActivate: () => void;
  readonly onSettings: () => void;
  readonly children: ReactNode;
}

function useHasSelection(editor: MintEditor | null) {
  const [hasSelection, setHasSelection] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const refresh = () => {
      const { anchor, head } = editor.getSelection();
      setHasSelection(anchor !== head);
    };
    refresh();
    return editor.subscribe(({ type }) => {
      if (type === "selection" || type === "change") refresh();
    });
  }, [editor]);
  return hasSelection;
}

/** The light part of the Writing Assistant that every tab carries. The panel is there once it is asked for. */
export function WritingAssistant(props: WritingAssistantProps) {
  const { editor, active, askRequest, taskRestore, onAsk, children } = props;
  const t = useT();
  const hasSelection = useHasSelection(editor);
  const [request, setRequest] = useState<PanelRequest | null>(null);
  const [placement, setPlacement] = useState<WritingPlacement>(null);
  /** Where the conversation or unsent message that the panel holds opens again. */
  const [resumeIn, setResumeIn] = useState<WritingPlacement>(null);
  const askShortcut = useShortcut("edit.askAI");
  const handled = useRef<unknown>(null);

  const receive = useEffectEvent((editor: MintEditor) => {
    if (askRequest && handled.current !== askRequest) {
      handled.current = askRequest;
      // Take the selection now: by the time the panel has loaded it may have changed.
      const selection = captureWritingSelection(editor, true);
      if (selection) setRequest({ kind: "ask", ask: askRequest, selection });
    }
  });
  // Layout effects, here and in the panel: what a command opens has the keyboard before the
  // command returns.
  useLayoutEffect(() => {
    if (editor && askRequest) receive(editor);
  }, [editor, askRequest]);
  useLayoutEffect(() => {
    if (editor && taskRestore) setRequest({ kind: "restore", restore: taskRestore });
  }, [editor, taskRestore]);

  const close = useCallback(() => {
    setPlacement(null);
    setResumeIn(null);
    setRequest(null);
  }, []);

  return (
    <div
      className={`relative grid min-h-0 min-w-0 flex-1 ${
        placement === "sidebar"
          ? "grid-rows-[minmax(0,1fr)_minmax(0,45%)] md:grid-cols-[minmax(0,1fr)_min(22rem,45%)] md:grid-rows-1"
          : "grid-rows-1"
      }`}
    >
      <div className="min-h-0 min-w-0">{children}</div>
      {!placement && active && (hasSelection || resumeIn) && (
        <div className="mint-popover absolute right-4 bottom-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-center justify-end gap-1 p-1">
          {resumeIn && (
            <Button className="mint-btn-ghost" onClick={() => setPlacement(resumeIn)}>
              {t("writing.resume")}
            </Button>
          )}
          {hasSelection && (
            <Button
              icon="textCursor"
              className="mint-btn-primary"
              title={
                askShortcut ? `${t("writing.ask")} (${formatAccelerator(askShortcut)})` : undefined
              }
              aria-keyshortcuts={askShortcut ? ariaKeyShortcut(askShortcut) : undefined}
              onClick={onAsk}
            >
              {t("writing.ask")}
            </Button>
          )}
        </div>
      )}
      {!editor && askRequest && active && <HoldKeyboard />}
      {editor && request && (
        <WritingPanel
          {...props}
          editor={editor}
          request={request}
          placement={placement}
          onPlacement={setPlacement}
          onResumeIn={setResumeIn}
          onClose={close}
        />
      )}
    </div>
  );
}
