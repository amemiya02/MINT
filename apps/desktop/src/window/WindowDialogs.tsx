import type { AnnotationTarget } from "@mint/editor";
import { ExternalAgentDialog } from "../ai/ExternalAgentPanel.tsx";
import { recordWritingResult, stopTrackingWritingResult } from "../ai/record-writing-result.ts";
import { WritingTasksDialog } from "../ai/WritingTasksDialog.tsx";
import { writingPreferenceFolder } from "../ai/writing-preferences.ts";
import { openWritingReviews } from "../ai/writing-tasks.ts";
import { AnnotationDialog } from "../annotations/AnnotationDialog.tsx";
import { CommandPalette } from "../command-palette/CommandPalette.tsx";
import type { CommandId } from "../commands.ts";
import { ExportDialog } from "../export/ExportDialog.tsx";
import type { RecentList } from "../folder/recent.ts";
import { HistoryDialog } from "../history/HistoryDialog.tsx";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { QuickOpen } from "../quick-open/QuickOpen.tsx";
import { SettingsDialog } from "../settings/SettingsDialog.tsx";
import { tabName } from "../tabs/tab-name.ts";
import type { Tab, TabStore } from "../tabs/tab-store.ts";
import type { WorkFolder } from "./useWorkFolder.ts";
import type { WritingDesk } from "./useWritingDesk.ts";

/** The dialog showing over the window. There is at most one. */
export type WindowDialog =
  | { readonly kind: "palette" }
  | { readonly kind: "quickOpen" }
  | { readonly kind: "settings" }
  | { readonly kind: "history"; readonly path: string }
  | { readonly kind: "export"; readonly tabId: number | null }
  | { readonly kind: "annotation"; readonly tab: Tab; readonly target: AnnotationTarget };

interface WindowDialogsProps {
  readonly platform: Platform;
  readonly store: TabStore;
  readonly dialog: WindowDialog | null;
  readonly close: () => void;
  readonly tabs: readonly Tab[];
  readonly active: Tab | null;
  readonly folder: WorkFolder;
  readonly recent: RecentList;
  readonly desk: WritingDesk;
  readonly run: (id: CommandId) => void;
  readonly remember: (kind: keyof RecentList, item: string) => void;
  readonly insertTemplate: (pluginId: string, name: string) => void;
  readonly onRecordingShortcut: (recording: boolean) => void;
  readonly report: (error: string | null) => void;
}

export function WindowDialogs(props: WindowDialogsProps) {
  const { dialog, desk } = props;
  return (
    <>
      {dialog && <CurrentDialog {...props} dialog={dialog} />}
      {desk.dialog && <TasksDialog {...props} mode={desk.dialog} />}
      {desk.agent && <AgentDialog {...props} agent={desk.agent} />}
    </>
  );
}

function CurrentDialog(props: WindowDialogsProps & { readonly dialog: WindowDialog }) {
  const t = useT();
  const { platform, store, dialog, tabs, active, folder } = props;
  const focus = (id: number | undefined) => {
    if (id !== undefined) store.editor(id)?.focus();
  };
  switch (dialog.kind) {
    case "palette":
      return (
        <CommandPalette
          recent={props.recent.commands}
          onChosen={(id) => props.remember("commands", id)}
          onRun={props.run}
          onJournal={folder.openJournal}
          onTemplate={props.insertTemplate}
          onClose={props.close}
        />
      );
    case "quickOpen":
      return (
        <QuickOpen
          platform={platform}
          folder={folder.root}
          recentDocuments={props.recent.documents}
          onOpenDocument={(path) => void store.openDocument(path)}
          onClose={props.close}
        />
      );
    case "settings":
      return (
        <SettingsDialog
          platform={platform}
          folder={folder.root}
          onClose={() => {
            props.close();
            props.onRecordingShortcut(false);
          }}
          onRecordingShortcut={props.onRecordingShortcut}
          onOpenFile={(path) => void store.openDocument(path)}
        />
      );
    case "history":
      if (active?.path !== dialog.path) return null;
      return (
        <HistoryDialog
          path={dialog.path}
          editor={store.editor(active.id)}
          platform={platform}
          onClose={() => {
            props.close();
            focus(active.id);
          }}
        />
      );
    case "export": {
      const tab = tabs.find(({ id }) => id === dialog.tabId);
      return (
        <ExportDialog
          platform={platform}
          lastFormat={props.recent.exports[0]}
          onExported={(format) => props.remember("exports", format)}
          onOpenFolder={async (path) => {
            await folder.open(path);
          }}
          path={tab ? (tab.path ?? tabName(t, tab)) : null}
          getText={() => (tab ? (store.editor(tab.id)?.getText() ?? tab.text) : "")}
          onClose={() => {
            props.close();
            focus(tab?.id);
          }}
        />
      );
    }
    case "annotation": {
      const { tab, target } = dialog;
      return (
        <AnnotationDialog
          target={target}
          onClose={() => {
            props.close();
            focus(tab.id);
          }}
          onSave={(note) => {
            const editor = store.editor(tab.id);
            if (editor) tab.document.annotations.add(target, note, editor.getText());
          }}
        />
      );
    }
  }
}

function TasksDialog({
  platform,
  desk,
  tabs,
  active,
  mode,
}: WindowDialogsProps & { readonly mode: NonNullable<WritingDesk["dialog"]> }) {
  const activeDocument = tabs.filter((tab) => tab.documentId === active?.documentId);
  return (
    <WritingTasksDialog
      tasks={platform.writingTasks}
      liveTasks={desk.tasks}
      path={active?.path ?? null}
      currentTabIds={new Set(activeDocument.map(({ id }) => id))}
      mode={mode}
      onScopeChange={(all) => desk.setDialog(all ? "all" : "current")}
      onClose={() => desk.setDialog(null)}
      onOpen={(task) => desk.openTask(task, mode === "review" ? active?.id : undefined)}
      onDelete={(id) => {
        stopTrackingWritingResult(platform.writingTasks, id);
        openWritingReviews(platform.writingTasks).get(id)?.remove();
      }}
    />
  );
}

function AgentDialog({
  platform,
  store,
  desk,
  tabs,
  folder,
  agent,
  report,
}: WindowDialogsProps & { readonly agent: NonNullable<WritingDesk["agent"]> }) {
  const t = useT();
  const { tabId, origin } = agent;
  const tab = tabs.find(({ id }) => id === tabId);
  return (
    <ExternalAgentDialog
      origin={origin}
      name={tab ? tabName(t, tab) : t("writing.scope.untitled")}
      folder={tab ? writingPreferenceFolder(folder.root, tab.path) : null}
      tabId={tabId}
      visible={agent.visible}
      onReveal={() => {
        store.activate(tabId);
        desk.showAgent(true);
      }}
      onHide={() => desk.showAgent(false)}
      onResult={(id, turn) => {
        recordWritingResult(platform.writingTasks, store, {
          tabId,
          id,
          turn,
          origin: {
            ...origin.range.current(),
            located: origin.range.hasBoundaries(),
            text: origin.text,
          },
          onError: () => report(t("writing.tasks.saveFailed")),
        });
      }}
      onClose={() => {
        desk.closeAgent();
        const current = store.getState().activeId;
        if (current !== null) store.editor(current)?.focus();
      }}
    />
  );
}
