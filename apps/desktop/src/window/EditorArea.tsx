import type { CodeBlockRenderer } from "@mint/editor";
import { type ReactNode, useMemo } from "react";
import { DraftComposer } from "../ai/DraftComposer.tsx";
import { WritingTasks } from "../ai/WritingTasks.tsx";
import type { CommandId } from "../commands.ts";
import { FindBar, type FindMode } from "../find/FindBar.tsx";
import type { RecentList } from "../folder/recent.ts";
import { useT } from "../i18n/index.ts";
import { isWithin } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { useInstallations } from "../plugins/Plugins.tsx";
import { timingRenderer } from "../plugins/timing-diagrams.ts";
import { useTabsState } from "../tabs/context.ts";
import { TabBar } from "../tabs/TabBar.tsx";
import type { Pane, Tab, TabStore } from "../tabs/tab-store.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { TabPanel } from "./TabPanel.tsx";
import type { WorkFolder } from "./useWorkFolder.ts";
import type { WritingDesk } from "./useWritingDesk.ts";
import { Welcome } from "./Welcome.tsx";

interface EditorAreaProps {
  readonly platform: Platform;
  readonly store: TabStore;
  readonly folder: WorkFolder;
  readonly desk: WritingDesk;
  readonly recent: RecentList;
  readonly find: { readonly mode: FindMode; readonly request: number } | null;
  readonly closeFind: () => void;
  readonly settingsOpen: boolean;
  readonly run: (id: CommandId) => void;
  readonly pickDocument: () => void;
  readonly report: (error: string | null) => void;
  readonly onEdited: (documentId: number) => void;
  readonly onEditorChange: () => void;
  readonly onModeChange: () => void;
}

/** The tabs of both panes with their documents, or the welcome page when nothing is open. */
export function EditorArea(props: EditorAreaProps) {
  const { platform, store, folder, desk, find, run } = props;
  const t = useT();
  const { tabs, activeId, selected } = useTabsState();
  const codeBlockRenderers = useCodeBlockRenderers();
  const split = selected.reference !== null;
  const tasks = (
    <WritingTasks
      tasks={desk.tasks}
      onAllTasks={() => desk.setDialog("all")}
      onReveal={(task) => void desk.openTask(task)}
    />
  );
  const bar = (pane: Pane, trailing: ReactNode) => (
    <div className="flex min-w-0">
      <div className="min-w-0 flex-1">
        <TabBar pane={pane} />
      </div>
      {trailing}
    </div>
  );
  return (
    <>
      {tabs.length > 0 && (
        <div className={split ? "grid grid-cols-2 divide-x divide-(--mint-line)" : "grid"}>
          {bar("primary", !split && tasks)}
          {split && bar("reference", tasks)}
        </div>
      )}
      {find && activeId !== null && (
        <FindBar
          mode={find.mode}
          request={find.request}
          editorKey={activeId}
          getEditor={() => store.editor(activeId)}
          onClose={props.closeFind}
        />
      )}
      <main className={`grid min-h-0 flex-1 grid-rows-1 ${split ? "grid-cols-2" : "grid-cols-1"}`}>
        {tabs.map((tab) => (
          <TabPanel
            key={tab.id}
            tab={tab}
            wikilinkIndex={
              folder.wikilinkIndex && tab.path && isWithin(tab.path, folder.wikilinkIndex.root)
                ? folder.wikilinkIndex
                : null
            }
            onLinkError={props.report}
            codeBlockRenderers={codeBlockRenderers}
            active={tab.id === activeId}
            visible={selected[tab.pane] === tab.id}
            platform={platform}
            folder={folder.root}
            askWriting={desk.request?.tabId === tab.id ? desk.request : null}
            writingTaskRestore={desk.restore?.tabId === tab.id ? desk.restore : null}
            settingsOpen={props.settingsOpen}
            onAskWriting={() => run("edit.askAI")}
            onWritingTasks={() => run("edit.writingTasks")}
            onOpenWritingReview={desk.openTask}
            onOpenSettings={() => run("app.settings")}
            onModeChange={props.onModeChange}
            onEditorChange={props.onEditorChange}
            onEdited={props.onEdited}
            drafting={drafting(tab)}
          />
        ))}
        {tabs.length === 0 && (
          <Welcome
            recent={props.recent}
            onNewDocument={() => run("file.new")}
            onDraft={() => run("file.draftWithAi")}
            onPickDocument={props.pickDocument}
            onPickFolder={() => void folder.pick()}
            onOpenDocument={(path) => void store.openDocument(path)}
            onOpenFolder={(path) => void folder.open(path)}
          />
        )}
      </main>
    </>
  );

  function drafting(tab: Tab) {
    if (desk.drafts.has(tab.id))
      return (
        <DraftComposer
          tab={tab}
          active={activeId === tab.id}
          folder={folder.root}
          settingsOpen={props.settingsOpen}
          canApplyDraft={() => emptyDraftEditor(store, tab.id) !== null}
          onDraft={(text) => {
            const editor = emptyDraftEditor(store, tab.id);
            if (!editor) return false;
            editor.replaceText(text);
            return true;
          }}
          onClose={desk.closeDraft}
          onSettings={() => run("app.settings")}
        />
      );
    if (activeId !== tab.id || tab.path !== null || tab.dirty) return null;
    return (
      <Button
        className="mint-btn-sm mint-btn-ghost mx-3 my-1.5 self-start"
        onClick={() => run("file.draftWithAi")}
      >
        <Icon name="textCursor" size={14} />
        {t("command.file.draftWithAi")}
      </Button>
    );
  }
}

/** The editor of an untitled document that is still empty: only that may receive a whole draft. */
export function emptyDraftEditor(store: TabStore, id: number) {
  const tab = store.getState().tabs.find((tab) => tab.id === id);
  if (tab?.path !== null) return null;
  const editor = store.editor(id);
  return editor?.getText() === "" ? editor : null;
}

function useCodeBlockRenderers(): readonly CodeBlockRenderer[] {
  const t = useT();
  const enabled = useInstallations().some(
    (i) => i.enabled && i.grants.includes("document.read") && "diagram" in i.manifest,
  );
  return useMemo(() => (enabled ? [timingRenderer(t)] : []), [enabled, t]);
}
