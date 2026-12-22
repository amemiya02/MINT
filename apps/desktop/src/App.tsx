import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useInlineWritingCompletion } from "./ai/useInlineWritingCompletion.ts";
import { WritingTaskNotices, WritingTasksContext } from "./ai/WritingTasks.tsx";
import { checkpointOpenWritingTasks, writingTaskWrites } from "./ai/writing-tasks.ts";
import { createAutosave } from "./autosave/autosave.ts";
import type { ShellCommandId } from "./commands.ts";
import { reasonOf } from "./errors.ts";
import type { FindMode } from "./find/FindBar.tsx";
import { renameBookmarks } from "./folder/bookmark-store.ts";
import { useRecent } from "./folder/recent.ts";
import { NavigationRail } from "./folder/Sidebar.tsx";
import { type Translate, useT } from "./i18n/index.ts";
import { documentExtensions } from "./paths.ts";
import { PlatformContext } from "./platform/context.ts";
import type { Platform } from "./platform/platform.ts";
import { insertTemplate } from "./plugins/host.ts";
import { pluginName, useInstallations } from "./plugins/Plugins.tsx";
import { createRecovery, type Recovery } from "./recovery/recovery.ts";
import { useSettingsStore } from "./settings/useSettings.ts";
import { TabStoreContext, useTabsState } from "./tabs/context.ts";
import { tabName } from "./tabs/tab-name.ts";
import { createTabStore, type TabError, type TabStore } from "./tabs/tab-store.ts";
import { useUpdates } from "./updates/updates.tsx";
import { EditorArea, emptyDraftEditor } from "./window/EditorArea.tsx";
import { askRestore, askSavePath, askUnsaved } from "./window/questions.ts";
import { SidePane } from "./window/SidePane.tsx";
import { StatusBar } from "./window/StatusBar.tsx";
import { StatusPlugins } from "./window/StatusPlugins.tsx";
import { AnnotationPanels, useAnnotations } from "./window/useAnnotations.tsx";
import { useDocumentMoves } from "./window/useDocumentMoves.ts";
import { useSidePane } from "./window/useSidePane.ts";
import { useWindowCommands } from "./window/useWindowCommands.ts";
import { useWorkFolder } from "./window/useWorkFolder.ts";
import { useWritingDesk } from "./window/useWritingDesk.ts";
import { type WindowDialog, WindowDialogs } from "./window/WindowDialogs.tsx";
import { WindowNotices } from "./window/WindowNotices.tsx";

/** One window of the shell. Each window owns its own tabs; nothing is shared between windows. */
export function App({ platform }: { readonly platform: Platform }) {
  const t = useT();
  const translate = useRef(t);
  translate.current = t;
  const settings = useSettingsStore();
  const [store] = useState(() =>
    createTabStore({
      platform,
      askUnsaved: (tab) => askUnsaved(platform, translate.current, tab),
      askSavePath: (tab, knownPaths) => askSavePath(platform, translate.current, tab, knownPaths),
    }),
  );
  const [autosave] = useState(() =>
    createAutosave({ store, isEnabled: () => settings.getSnapshot().settings.autosave }),
  );
  useEffect(() => () => autosave.dispose(), [autosave]);
  const [recovery] = useState(() => createRecovery({ platform, store }));
  useEffect(() => recovery.start(), [recovery]);
  useEffect(() => {
    void recovery.offerRestore((paths) => askRestore(platform, translate.current, paths));
  }, [platform, recovery]);

  const onEdited = useCallback(
    (id: number) => {
      autosave.edited(id);
      recovery.edited(id);
    },
    [autosave, recovery],
  );

  return (
    <PlatformContext value={platform}>
      <TabStoreContext value={store}>
        <Window platform={platform} store={store} recovery={recovery} onEdited={onEdited} />
      </TabStoreContext>
    </PlatformContext>
  );
}

interface WindowProps {
  readonly platform: Platform;
  readonly store: TabStore;
  readonly recovery: Recovery;
  /** Called after every edit the user makes in a tab. */
  readonly onEdited: (id: number) => void;
}

function Window({ platform, store, recovery, onEdited }: WindowProps) {
  const t = useT();
  const settings = useSettingsStore();
  const plugins = useInstallations();
  const { tabs, activeId, errors } = useTabsState();
  const active = tabs.find((tab) => tab.id === activeId) ?? null;
  const activePath = active?.path ?? null;
  const editor = activeId === null ? null : store.editor(activeId);
  const name = active && tabName(t, active);
  // Editors attach after their tab mounts and own their mode; draw again when they report either.
  const [, editorChanged] = useReducer((n: number) => n + 1, 0);

  /** Errors from folder actions and other shell commands; document errors live in the tab store. */
  const [error, report] = useState<string | null>(null);
  const [dialog, setDialog] = useState<WindowDialog | null>(null);
  /** Show a dialog, unless one is open that holds what the user has entered so far. */
  const showDialog = (next: WindowDialog) =>
    setDialog((shown) =>
      shown && ["annotation", "export", "settings"].includes(shown.kind) ? shown : next,
    );
  const settingsOpen = dialog?.kind === "settings";
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [find, setFind] = useState<{ mode: FindMode; request: number } | null>(null);

  const focusEditor = () => editor?.focus();
  const pane = useSidePane(focusEditor);
  const { recent, add: addRecent, renamed: recentRenamed } = useRecent(platform);
  const folder = useWorkFolder({
    platform,
    store,
    report,
    onOpened(root, path) {
      if (path !== root) {
        // Earlier versions remembered the folder by the path it was opened with.
        const { wikilinkFolders } = settings.getSnapshot().settings;
        if (wikilinkFolders.includes(path))
          void settings.set("wikilinkFolders", [
            ...new Set(wikilinkFolders.map((known) => (known === path ? root : known))),
          ]);
        renameBookmarks(path, root);
        recentRenamed(path, root);
      }
      pane.show("files");
      addRecent("folders", root);
    },
  });
  const moves = useDocumentMoves(platform, store, folder, report, focusEditor);
  const desk = useWritingDesk(platform, store, folder);
  const annotations = useAnnotations(platform, store);
  const updates = useUpdates(platform);
  const completion = useInlineWritingCompletion(platform, store, activeId, editor, settingsOpen);

  useEffect(
    () =>
      store.onRenamed((from, to) => {
        renameBookmarks(from, to);
        recentRenamed(from, to);
      }),
    [store, recentRenamed],
  );

  // Every document shown in this window, however it was opened, counts as recent.
  useEffect(() => {
    if (activePath === null) return;
    addRecent("documents", activePath);
    report(null);
  }, [activePath, addRecent]);

  // Documents and folders handed over from outside (file manager, command line, a second launch).
  const { open: openFolder } = folder;
  useEffect(
    () =>
      platform.onOpenPaths((paths) => {
        for (const { path, kind } of paths) {
          if (kind === "directory") void openFolder(path);
          else void store.openDocument(path);
        }
      }),
    [platform, store, openFolder],
  );

  useEffect(
    () =>
      platform.onCloseRequested(async () => {
        await checkpointOpenWritingTasks(platform.writingTasks);
        if (!(await store.closeAll())) return false;
        // Closed tabs need no recovery: let their snapshots be removed before the window goes.
        await Promise.all([
          recovery.settled(),
          annotations.storage.settled(),
          writingTaskWrites(platform.writingTasks),
        ]);
        return true;
      }),
    [platform, store, recovery, annotations.storage],
  );

  const dirty = active?.dirty ?? false;
  useEffect(() => {
    const title = name
      ? t(dirty ? "window.titleUnsaved" : "window.title", { name })
      : t("app.name");
    void platform.setWindowTitle(title);
  }, [name, dirty, platform, t]);

  const pickDocument = async () => {
    const path = await platform.showOpenDialog({
      title: t("dialog.open.title"),
      filters: [{ name: t("dialog.filter.markdown"), extensions: documentExtensions }],
    });
    if (path) await store.openDocument(path);
  };

  function insertAtSelection(text: string) {
    if (!editor) return false;
    editor.execute("pastePlainText", text);
    editor.focus();
    return true;
  }

  /**
   * Insert a template. A block template (heading, list, quote, table, fence or several
   * lines) inserted mid-line starts a paragraph of its own, so its first line still parses
   * as the block it is meant to be.
   */
  function insertTemplateAtSelection(text: string) {
    if (!editor) return false;
    const { anchor, head } = editor.getSelection();
    const before = editor.getText().slice(0, Math.min(anchor, head));
    const block = text.includes("\n") || /^(#{1,6}\s|[-*+]\s|>|\||```|~~~|\d+[.)]\s)/.test(text);
    return insertAtSelection(block && before && !before.endsWith("\n") ? `\n\n${text}` : text);
  }

  const showFind = (mode: FindMode) => {
    if (active) setFind((shown) => ({ mode, request: (shown?.request ?? 0) + 1 }));
  };
  const toggleSetting = (
    key: "spellcheck" | "vimMode" | "focusMode" | "typewriterMode" | "formattingToolbar",
  ) => void settings.set(key, !settings.getSnapshot().settings[key]);
  const askWriting = (request: Omit<NonNullable<typeof desk.request>, "tabId">) => {
    report(null);
    desk.ask({ tabId: activeId ?? store.newDocument(), ...request });
  };

  const handlers: Record<ShellCommandId, () => void> = {
    "file.open": () => void pickDocument(),
    "file.openFolder": () => void folder.pick(),
    "file.quickOpen": () => showDialog({ kind: "quickOpen" }),
    "file.new": () => void store.newDocument(),
    "file.draftWithAi": () =>
      desk.startDraft(
        active && emptyDraftEditor(store, active.id) ? active.id : store.newDocument(),
      ),
    "file.save": () => {
      if (active) void store.save(active.id);
    },
    "file.saveAs": () => {
      if (active) void store.saveAs(active.id);
    },
    "file.history": () => {
      if (activePath !== null) showDialog({ kind: "history", path: activePath });
    },
    "file.export": () => {
      if (active || plugins.some((i) => i.enabled && "importer" in i.manifest))
        showDialog({ kind: "export", tabId: activeId });
    },
    "edit.find": () => showFind("find"),
    "edit.replace": () => showFind("replace"),
    "edit.searchFolder": () => pane.show("search"),
    "edit.askAI": () => askWriting({}),
    "edit.askFolderAI": () => {
      if (folder.root === null) report(t("writing.tasks.noFolder"));
      else askWriting({ folder: folder.root });
    },
    "edit.writingTasks": () => desk.setDialog(active ? "current" : "all"),
    "edit.reviewProposedEdits": () => {
      if (active) desk.setDialog("review");
    },
    "edit.addAnnotation": () => {
      if (!active) return;
      annotations.setOpen(true);
      const target = editor?.getAnnotationTarget();
      if (target) showDialog({ kind: "annotation", tab: active, target });
    },
    "edit.reviewDocument": () => {
      if (active) annotations.review(active.documentId, "document");
    },
    "view.annotations": () => {
      if (active) annotations.setOpen((open) => !open);
    },
    "edit.askExternalAgent": () =>
      report(desk.askAgent(activeId) ? null : t("agent.needSelection")),
    "edit.pastePlainText": () => {
      if (!editor) return;
      void platform.readClipboardText().then(
        (text) => {
          if (text) editor.execute("pastePlainText", text);
          editor.focus();
        },
        (e: unknown) => report(t("error.pastePlainText", { reason: reasonOf(e) })),
      );
    },
    "edit.toggleSpellcheck": () => toggleSetting("spellcheck"),
    "edit.toggleProofreading": () => {
      const { proofreading, proofreadingModel } = settings.getSnapshot().settings;
      void settings.set("proofreading", !proofreading);
      if (!proofreading && !proofreadingModel) showDialog({ kind: "settings" });
      // Closing the Command Palette restores focus. Refresh the editor's DOM selection too.
      else focusEditor();
    },
    "view.toggleVimMode": () => toggleSetting("vimMode"),
    "tab.close": () => {
      if (active) void store.close(active.id);
      else void platform.closeWindow();
    },
    "view.openInOtherPane": () => {
      if (active) store.openInOtherPane(active.id);
    },
    "view.toggleFormattingToolbar": () => toggleSetting("formattingToolbar"),
    "view.focusOtherPane": () => store.focusOtherPane(),
    "view.closeReferencePane": () => store.closeReferencePane(),
    "tab.next": () => store.activateNext(),
    "tab.previous": () => store.activatePrevious(),
    "view.toggleSidebar": pane.toggleVisible,
    "view.outline": () => pane.toggle("outline"),
    "view.toggleFocusMode": () => toggleSetting("focusMode"),
    "view.toggleTypewriterMode": () => toggleSetting("typewriterMode"),
    "window.new": () => void platform.openWindow(),
    "app.settings": () => showDialog({ kind: "settings" }),
    "app.checkForUpdates": () => updates.check(),
    "app.quit": () => void platform.quit(),
    "view.commandPalette": () => showDialog({ kind: "palette" }),
  };
  const run = useWindowCommands(platform, store, handlers, !recordingShortcut);

  return (
    <WritingTasksContext value={desk.publishTask}>
      <div className="flex h-full flex-col bg-(--mint-bg) text-(--mint-fg)">
        <WindowNotices
          updates={updates}
          errors={[
            ...(annotations.failure
              ? [
                  {
                    text: t("annotations.storageError", annotations.failure),
                    dismiss: annotations.dismissFailure,
                  },
                ]
              : []),
            ...(error ? [{ text: error, dismiss: () => report(null) }] : []),
            ...errors.map((failed) => ({
              text: errorMessage(t, failed),
              dismiss: () => store.dismissError(failed),
            })),
          ]}
          moves={moves}
          folder={folder.root}
          completion={completion}
        />
        <div className="flex min-h-0 flex-1">
          <NavigationRail
            plugins={pane.plugins.map(({ manifest }) => ({
              id: manifest.id,
              label: pluginName(manifest, t),
            }))}
            active={pane.tool}
            onToggle={pane.toggle}
          />
          <SidePane
            platform={platform}
            store={store}
            pane={pane}
            folder={folder}
            moves={moves}
            editor={editor}
            documentName={name}
            documentPath={activePath}
            report={report}
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <EditorArea
                  platform={platform}
                  store={store}
                  folder={folder}
                  desk={desk}
                  recent={recent}
                  find={find}
                  closeFind={() => setFind(null)}
                  settingsOpen={settingsOpen}
                  run={run}
                  pickDocument={() => void pickDocument()}
                  report={report}
                  onEdited={onEdited}
                  onEditorChange={editorChanged}
                  onModeChange={editorChanged}
                />
              </div>
              <AnnotationPanels
                annotations={annotations}
                store={store}
                tabs={tabs}
                active={active}
                folder={folder.root}
                settingsOpen={settingsOpen}
                openSettings={() => run("app.settings")}
              />
            </div>
            {active && (
              <StatusBar
                tab={active}
                name={name ?? ""}
                editor={editor}
                annotationsOpen={annotations.open}
                run={run}
                plugins={
                  <StatusPlugins
                    platform={platform}
                    store={store}
                    tab={active}
                    insert={insertAtSelection}
                  />
                }
              />
            )}
          </div>
        </div>
        <WindowDialogs
          platform={platform}
          store={store}
          dialog={dialog}
          close={() => setDialog(null)}
          tabs={tabs}
          active={active}
          folder={folder}
          recent={recent}
          desk={desk}
          run={run}
          remember={addRecent}
          insertTemplate={(id, template) => {
            const result = insertTemplate(id, template, insertTemplateAtSelection);
            if (result === "ok") report(null);
            else report(t(result === "denied" ? "plugin.writeDenied" : "plugin.templateEmpty"));
          }}
          onRecordingShortcut={setRecordingShortcut}
          report={report}
        />
        <WritingTaskNotices tasks={desk.tasks} onReveal={(task) => void desk.openTask(task)} />
      </div>
    </WritingTasksContext>
  );
}

function errorMessage(t: Translate, error: TabError): string {
  if (error.kind === "staleSearchResult" || error.kind === "staleCitation")
    return t(`error.${error.kind}`);
  if (error.kind === "alreadyOpen") return t("error.alreadyOpen", { path: error.path });
  if ("fragment" in error) return t(`error.${error.kind}`, { fragment: error.fragment });
  const params = { path: error.path, reason: error.reason };
  return t(`error.${error.kind}`, params);
}
