import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import {
  Menu,
  MenuItem,
  PredefinedMenuItem,
  type PredefinedMenuItemOptions,
  Submenu,
} from "@tauri-apps/api/menu";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getAllWindows, getCurrentWindow } from "@tauri-apps/api/window";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { message } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { check } from "@tauri-apps/plugin-updater";
import { createModelSender, type ModelResponseEvent } from "../ai/model.ts";
import type { WritingReply } from "../ai/writing-sender.ts";
import { isMac } from "../keys.ts";
import { type PrintJob, printEvents } from "../print/protocol.ts";
import { pickBrowserFile } from "./pick-file.ts";
import type {
  DirectoryEntry,
  FileMatches,
  MenuItemSpec,
  OpenedPath,
  Platform,
  RecoverySnapshot,
  SettingsFile,
} from "./platform.ts";

/** What the backend's `search_folder` sends on its channel. */
type SearchEvent =
  | ({ readonly kind: "file" } & FileMatches)
  | { readonly kind: "done"; readonly truncated: boolean };

const nativeItems = {
  cut: "Cut",
  copy: "Copy",
  paste: "Paste",
  selectAll: "SelectAll",
} as const satisfies Record<string, PredefinedMenuItemOptions["item"]>;

type NativeModelEvent =
  | { readonly kind: "started" }
  | Exclude<ModelResponseEvent, { kind: "data" | "done" }>
  | { readonly kind: "done"; readonly error: number | string | null }
  | { readonly kind: "data"; readonly bytes: number[] };

/** Lets the backend stop a request, which it can only do once it has started it. */
function writingCancellation(signal?: AbortSignal) {
  const requestId = crypto.randomUUID();
  let started = false;
  function stop() {
    if (started) void invoke("stop_writing_request", { requestId }).catch(() => {});
  }
  signal?.addEventListener("abort", stop, { once: true });
  return {
    requestId,
    stop,
    started() {
      started = true;
      if (signal?.aborted) stop();
    },
    dispose() {
      signal?.removeEventListener("abort", stop);
    },
  };
}

/** `onMessage` can throw to stop the request, which then rejects with that error. */
async function runWritingChannel<E extends { kind: string }, R>(
  signal: AbortSignal | undefined,
  onMessage: (event: Exclude<E, { kind: "started" }>, finish: (result: R) => void) => void,
  start: (onEvent: Channel<E>, requestId: string) => Promise<void>,
): Promise<R> {
  if (signal?.aborted) throw "stopped";
  const cancellation = writingCancellation(signal);
  let finish: (result: R) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const completed = new Promise<R>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  // It can reject before `start` has returned and it is awaited below.
  completed.catch(() => {});
  const onEvent = new Channel<E>((event) => {
    if (event.kind === "started") {
      cancellation.started();
      return;
    }
    try {
      onMessage(event as Exclude<E, { kind: "started" }>, finish);
    } catch (error) {
      fail(error);
      cancellation.stop();
    }
  });
  try {
    await start(onEvent, cancellation.requestId);
    // The invoke result can arrive before the ordered channel's last chunk.
    return await completed;
  } finally {
    cancellation.dispose();
    onEvent.onmessage = () => {};
  }
}

async function watchChannel<T>(
  command: "watch_file" | "watch_folder",
  path: string,
  onMessage: (payload: T) => void,
): Promise<() => void> {
  const channel = new Channel<T>();
  channel.onmessage = onMessage;
  const id = await invoke<number>(command, { path, onChange: channel });
  return () => void invoke<void>("unwatch_folder", { id });
}

async function openWebviewWindow(
  label: string,
  options: ConstructorParameters<typeof WebviewWindow>[1],
): Promise<void> {
  const window = new WebviewWindow(label, options);
  await new Promise<void>((resolve, reject) => {
    void window.once("tauri://created", () => resolve());
    void window.once("tauri://error", (e) => reject(new Error(String(e.payload))));
  });
}

const sendTauriModelMessage = createModelSender(async (request, receive, signal) => {
  const error = await runWritingChannel<NativeModelEvent, number | string | null>(
    signal,
    (event, finish) => {
      receive(event.kind === "data" ? { ...event, bytes: Uint8Array.from(event.bytes) } : event);
      if (event.kind === "done") finish(event.error);
    },
    (onEvent, requestId) =>
      "connectionId" in request
        ? invoke<void>("send_connected_model_request", { ...request, onEvent, requestId })
        : invoke<void>("send_model_request", { request, onEvent, requestId }),
  );
  if (error !== null) throw error;
});

/** Platform implementation for the desktop app: Tauri IPC to the Rust backend. */
export function createTauriPlatform(): Platform {
  return {
    locale: navigator.language,
    writingTasks: {
      list: (path, all) => invoke("list_writing_tasks", { path, all }),
      has: (path) => invoke("has_writing_tasks", { path }),
      listReviewsInFolder: (folder) => invoke("list_writing_reviews_in_folder", { folder }),
      create: (task) => invoke("create_writing_task", { task }),
      update: (task, expectedUpdatedAt) =>
        invoke("update_writing_task", { task, expectedUpdatedAt }),
      remove: (id) => invoke("delete_writing_task", { id }),
      createTemporary: (id) => invoke("create_temporary_writing_task", { id }),
      removeTemporary: (id) => invoke("delete_temporary_writing_task", { id }),
    },
    hasWritingTasks: (path) => invoke("has_writing_tasks", { path }),
    externalAgent: {
      discover: () => invoke("discover_external_agents"),
      saved: () => invoke("saved_external_agents"),
      inspect: (path) => invoke("inspect_external_agent", { path }),
      approve: ({ path, revision }, access) =>
        invoke("approve_external_agent", { path, revision, access }),
      forget: (path) => invoke("forget_external_agent", { path }),
      async send({ path, revision }, access, request, options) {
        const args = { path, revision, access, request, taskId: options?.taskId };
        if (!options?.signal && !options?.onDelta) return invoke("send_external_agent", args);
        type AgentEvent =
          | { kind: "started" }
          | { kind: "text"; text: string }
          | { kind: "done"; reply: WritingReply | null; error: string | null };
        const { error, reply } = await runWritingChannel<
          AgentEvent,
          Extract<AgentEvent, { kind: "done" }>
        >(
          options.signal,
          (event, finish) => {
            if (event.kind === "done") finish(event);
            else if (event.kind === "text" && !options.signal?.aborted)
              options.onDelta?.(event.text);
          },
          (onEvent, requestId) => invoke("send_external_agent", { ...args, onEvent, requestId }),
        );
        if (error || !reply) throw error ?? "agentFailed";
        return reply;
      },
    },
    async sendMcpRequest(request, signal) {
      signal?.throwIfAborted();
      const { requestId, started, dispose } = writingCancellation(signal);
      const onStarted = new Channel<null>(started);
      try {
        return await invoke("send_mcp_request", { request, requestId, onStarted });
      } finally {
        dispose();
      }
    },
    sendModelMessage: sendTauriModelMessage,
    listModelConnections: () => invoke("list_model_connections"),
    saveModelConnection: (connection) => invoke("save_model_connection", { connection }),
    disconnectModelConnection: (id) => invoke("disconnect_model_connection", { id }),
    listZoteroItems: (start, query) => invoke("list_zotero_items", { start, query }),
    savesPdfDirectly: /Windows/.test(navigator.userAgent),
    readTextFile: (path) => invoke<string>("read_text_file", { path }),
    readBinaryFile: (path) => invoke<ArrayBuffer>("read_binary_file", { path }),
    writeBinaryFile: (path, bytes) =>
      invoke<void>("write_binary_file", { path, data: toBase64(bytes) }),
    writeTextFile: (path, text) => invoke<void>("write_text_file", { path, text }),
    saveDocument: (path, text, expected) => invoke("save_document", { path, text, expected }),
    resolveDocumentPath: (path) => invoke<string>("resolve_document_path", { path }),
    recordVersion: (path, text) => invoke<void>("record_version", { path, text }),
    listVersions: (path) => invoke<number[]>("list_versions", { path }),
    readVersion: (path, id) => invoke<string>("read_version", { path, id }),
    readAnnotations: (path) => invoke("read_annotations", { path }),
    updateAnnotations: (path, changes) => invoke<void>("update_annotations", { path, changes }),
    watchFile: (path, onChange) => watchChannel<null>("watch_file", path, () => onChange()),
    pickFile: pickBrowserFile,
    // A document dialog grants the directory of the file the user chooses.
    showOpenDialog: ({ title, filters }) =>
      invoke<string | null>("show_open_dialog", { title, filters }),
    showSaveDialog: ({ title, defaultPath, filters, knownPaths = [] }) =>
      invoke<string | null>("show_save_dialog", { title, defaultPath, filters, knownPaths }),
    async printDocument(html, options) {
      // A window of its own shows the document and opens the print dialog on it (src/print/main.ts).
      const label = `print-${crypto.randomUUID()}`;
      const { title } = options;
      const job: PrintJob = { html, ...options };
      let deliver = (_sent: Promise<void>) => {};
      const delivered = new Promise<void>((resolve) => {
        deliver = resolve;
      });
      const stop = await listen<string>(printEvents.ready, (event) => {
        if (event.payload !== label) return;
        stop();
        deliver(emitTo(label, printEvents.document, job));
      });
      try {
        await openWebviewWindow(label, {
          url: "/print.html",
          title,
          width: 860,
          height: 900,
        });
      } catch (e) {
        stop();
        throw e;
      }
      await delivered;
    },
    showOpenFolderDialog: ({ title }) =>
      invoke<string | null>("show_open_folder_dialog", { title }),
    readDirectory: (path) => invoke<DirectoryEntry[]>("read_directory", { path }),
    listFolderFiles: (path, extensions) =>
      invoke<string[]>("list_folder_files", { path, extensions }),
    matchSearchLabels: (query, labels) =>
      invoke<number[]>("match_search_labels", { query, labels }),
    async searchFolder(path, query, extensions, listener) {
      const channel = new Channel<SearchEvent>();
      let cancelled = false;
      channel.onmessage = (event) => {
        if (cancelled) return;
        if (event.kind === "file") listener.onFile(event);
        else listener.onDone({ truncated: event.truncated });
      };
      const id = await invoke<number>("search_folder", {
        path,
        query,
        extensions,
        onEvent: channel,
      });
      return () => {
        cancelled = true;
        void invoke<void>("cancel_search", { id });
      };
    },
    saveAsset: (directory, fileName, data) =>
      invoke<string>("save_asset", { directory, fileName, data: toBase64(data) }),
    // The asset protocol only serves files under granted roots (the backend widens its scope
    // as the user opens documents and folders); other local images fail to load.
    assetUrl: (path) => convertFileSrc(path),
    ensureDocument: (path, initialText) => invoke<void>("ensure_document", { path, initialText }),
    createFile: (path) => invoke<void>("create_file", { path }),
    createDirectory: (path) => invoke<void>("create_directory", { path }),
    applyDocumentEdit: (edit) => invoke<void>("apply_document_edit", { ...edit }),
    applyFolderDocumentEdit: (root, edit) => invoke<void>("apply_document_edit", { ...edit, root }),
    rename: (from, to) => invoke<void>("rename_path", { from, to }),
    moveToTrash: (path) => invoke<void>("move_to_trash", { path }),
    watchFolder: (path, onChange) => watchChannel<string[]>("watch_folder", path, onChange),
    readAppData: (name) => invoke<string | null>("read_app_data", { name }),
    writeAppData: (name, text) => invoke<void>("write_app_data", { name, text }),
    compareAndWriteAppData: (name, expected, text) =>
      invoke<boolean>("compare_and_write_app_data", { name, expected, text }),
    // Rejects when the clipboard cannot be read, or holds no text (an image, say).
    readClipboardText: () => readText(),
    writeClipboardText: (text) => writeText(text),
    openExternal: (url) => openUrl(url),
    themesPath: () => invoke<string>("themes_path"),
    async showQuestionDialog({ title, message: text, yes, no, cancel }) {
      const answer = await message(text, {
        title,
        kind: "warning",
        buttons: { yes, no, cancel },
      });
      // Custom buttons answer with their label on some platforms, the button kind on others.
      if (answer === yes || answer === "Yes") return "yes";
      if (answer === no || answer === "No") return "no";
      return "cancel";
    },
    setWindowTitle: (title) => getCurrentWindow().setTitle(title),
    setMenu(menu) {
      const generation = ++menuGeneration;
      const run = async () => {
        if (generation !== menuGeneration) return;
        const submenus = await Promise.all(
          menu.map(async (m) =>
            Submenu.new({ text: m.label, items: await Promise.all(m.items.map(toNativeItem)) }),
          ),
        );
        if (generation !== menuGeneration) return;
        const next = await Menu.new({ items: submenus });
        if (generation !== menuGeneration) return;
        windowMenu = next;
        if (isMac) {
          ensureMenuFollowsFocus();
          // A lone window owns the app menu even when macOS opens a document in the background.
          if ((await getCurrentWindow().isFocused()) || (await getAllWindows()).length === 1) {
            if (generation === menuGeneration) await next.setAsAppMenu();
          }
        } else {
          await next.setAsWindowMenu(getCurrentWindow());
        }
      };
      const done = menuInstall.then(run, run);
      menuInstall = done.catch(() => {});
      return done;
    },
    openWindow: () =>
      openWebviewWindow(`window-${crypto.randomUUID()}`, {
        url: "/",
        title: "MINT",
        width: 1000,
        height: 720,
        minWidth: 480,
        minHeight: 320,
        // Let files dropped on the window reach the page (image drops into the editor).
        dragDropEnabled: false,
      }),
    closeWindow: () => getCurrentWindow().close(),
    quit: () => invoke<void>("quit"),
    onCloseRequested(handler) {
      // Tauri destroys the window after the listener unless it calls preventDefault().
      const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
        let closes = false;
        try {
          closes = await handler();
        } finally {
          if (!closes) {
            event.preventDefault();
            void invoke<void>("keep_running");
          }
        }
      });
      return () => void unlisten.then((stop) => stop());
    },
    settingsPath: () => invoke<string>("settings_path"),
    readSettings: () => invoke<SettingsFile>("read_settings"),
    patchSettings(key, value) {
      const run = () => invoke<void>("patch_settings", { key, value });
      settingsPatched = settingsPatched.then(run, run);
      return settingsPatched;
    },
    onOpenPaths(listener) {
      const take = () =>
        void invoke<OpenedPath[]>("take_opened_paths").then((paths) => {
          if (paths.length > 0) listener(paths);
        });
      const unlisten = listen("paths-opened", take);
      // Paths wait in the backend until a window takes them. Any that arrived while the
      // listener was being registered announced themselves too early.
      void unlisten.then(take);
      return () => void unlisten.then((stop) => stop());
    },
    onSettingsChanged(listener) {
      const unlisten = listen<SettingsFile>("settings-changed", (event) => listener(event.payload));
      return () => void unlisten.then((stop) => stop());
    },
    takeRecoverySnapshots: () => invoke<RecoverySnapshot[]>("take_recovery_snapshots"),
    writeRecoverySnapshot: (id, contents) =>
      invoke<void>("write_recovery_snapshot", { id, contents }),
    deleteRecoverySnapshot: (id) => invoke<void>("delete_recovery_snapshot", { id }),
    isMainWindow: getCurrentWindow().label === "main",
    async checkForUpdate() {
      // The backend knows whether this build was given an updater key and endpoint.
      if (!(await invoke<boolean>("updates_supported"))) return { status: "unavailable" };
      const update = await check();
      if (!update) return { status: "upToDate" };
      return {
        status: "available",
        update: {
          version: update.version,
          install: () => invoke<void>("install_update", { rid: update.rid }),
        },
      };
    },
  };
}

/** The last settings change, which the next one waits for so that they apply in order. */
let settingsPatched: Promise<void> = Promise.resolve();
let windowMenu: Menu | null = null;
let menuGeneration = 0;
let menuInstall: Promise<void> = Promise.resolve();
let followingFocus = false;

function ensureMenuFollowsFocus() {
  if (followingFocus) return;
  followingFocus = true;
  void getCurrentWindow().onFocusChanged(({ payload: focused }) => {
    if (focused && windowMenu) void windowMenu.setAsAppMenu();
  });
}

function toNativeItem(item: MenuItemSpec) {
  switch (item.kind) {
    case "command":
      return MenuItem.new({
        id: item.id,
        text: item.label,
        ...(item.accelerator ? { accelerator: item.accelerator } : {}),
        action: () => item.run(),
      });
    case "separator":
      return PredefinedMenuItem.new({ item: "Separator" });
    case "native":
      return PredefinedMenuItem.new({ item: nativeItems[item.action], text: item.label });
  }
}

/** Binary data travels over IPC as base64: far smaller than a JSON array of numbers. */
function toBase64(data: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < data.length; i += 0x8000) {
    binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
