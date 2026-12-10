import { type MintEditor, SharedDocument } from "@mint/editor";
import { matchingHeadings } from "@mint/markdown";
import { type FolderReference, locateCitation } from "../backlinks/references.ts";
import { reasonOf } from "../errors.ts";
import { isWithin, rebasePath } from "../paths.ts";
import type { FolderDocumentEdit, Platform } from "../platform/platform.ts";

export type Pane = "primary" | "reference";

/** One open document in this window. */
export interface Tab {
  readonly id: number;
  readonly documentId: number;
  readonly document: SharedDocument;
  readonly pane: Pane;
  /** Where the document is saved; `null` for an untitled document that has not been saved yet. */
  readonly path: string | null;
  /** An untitled document's number in this window (Untitled, Untitled 2, …); `null` once it has a path. */
  readonly untitled: number | null;
  /**
   * Text the tab's editor starts from: as read from disk, or unsaved work
   * restored from the recovery area. The editor owns the live text.
   */
  readonly text: string;
  readonly dirty: boolean;
  /** A change made to the document on disk by another program that the user has to know about. */
  readonly external: ExternalChange | null;
}

export type ExternalChange =
  /** The document changed on disk while the tab had unsaved changes. */
  | { readonly kind: "conflict"; readonly diskText: string }
  /** The document was deleted or renamed away. */
  | { readonly kind: "missing" };

/** How the user settles a conflict between the tab and the document on disk. */
export type ConflictChoice = "keepMine" | "loadDisk";
/** A range within one line of a document, e.g. a global search match. */
export interface LineRange {
  /** Original line text when navigating from a search result on disk. */
  readonly text?: string;
  /** Folder search counts line feeds. Markdown also counts a standalone carriage return. */
  readonly lineEndings?: "lf" | "markdown";
  /** 1-based line number. */
  readonly line: number;
  /** `[from, to)` as UTF-16 offsets into the line. */
  readonly from: number;
  readonly to: number;
}

/** A folder text hit can move while the open draft is edited. Prefer its reported line,
 * then accept a unique occurrence of the same line in the draft. */
function startOfMatch(text: string, range: LineRange): number | null {
  const markdown = range.lineEndings === "markdown";
  const expected = range.text;
  const len = text.length;
  let start = 0;
  let lineNumber = 1;
  let matches = 0;
  let candidate = 0;
  for (;;) {
    let end = text.indexOf("\n", start);
    if (markdown) {
      const cr = text.indexOf("\r", start);
      if (cr !== -1 && (end === -1 || cr < end) && text.charCodeAt(cr + 1) !== 10) {
        end = cr;
      }
    }
    const lineEnd = end === -1 ? len : end;
    let matched = expected === undefined;
    if (expected !== undefined) {
      let trimmedEnd = lineEnd;
      while (trimmedEnd > start && text.charCodeAt(trimmedEnd - 1) === 13) trimmedEnd--;
      if (trimmedEnd - start === expected.length) {
        matched = expected.length === 0 || text.slice(start, trimmedEnd) === expected;
      }
    }
    if (matched) {
      if (lineNumber === range.line) return start;
      candidate = start;
      matches++;
    }
    if (end === -1) break;
    start = end + 1;
    lineNumber++;
  }
  return matches === 1 || expected === undefined ? candidate : null;
}

export type DocumentLocation =
  | LineRange
  | { readonly citation: FolderReference }
  | { readonly sourceFrom: number; readonly sourceTo: number }
  | { readonly fragment: string };

export interface TabsState {
  readonly tabs: readonly Tab[];
  readonly activeId: number | null;
  readonly selected: Readonly<Record<Pane, number | null>>;
  readonly error: TabError | null;
}

export type TabError =
  | { readonly kind: "staleSearchResult" }
  | { readonly kind: "staleCitation" }
  | { readonly kind: "alreadyOpen"; readonly path: string }
  | { readonly kind: "missingHeading" | "ambiguousHeading"; readonly fragment: string }
  | { readonly kind: "open"; readonly path: string; readonly reason: string }
  | { readonly kind: "save" | "history"; readonly path: string; readonly reason: string }
  /** The document cannot be watched: changes other programs make to it go unnoticed. */
  | { readonly kind: "watch"; readonly path: string; readonly reason: string };

/** What the user wants to do with unsaved changes when a tab closes. */
export type UnsavedChoice = "save" | "discard" | "cancel";

export interface TabStoreOptions {
  readonly platform: Platform;
  /** Ask the user what to do with a tab that has unsaved changes. */
  readonly askUnsaved: (tab: Tab) => Promise<UnsavedChoice>;
  /** Ask the user where to save a tab's document (Save As, or the first save of an untitled one); `null` if cancelled. */
  readonly askSavePath: (tab: Tab, knownPaths: string[]) => Promise<string | null>;
}

/**
 * The tabs of one window and the documents they hold. Framework-agnostic so
 * any part of the shell (menu commands, the file tree, links) can drive it;
 * React subscribes through `subscribe`/`getState`.
 *
 * `openDocument(path)` is the single entry point for showing a document: it
 * focuses the tab if the document is already open, otherwise reads the file
 * and opens a new tab.
 */
export interface TabStore {
  getState(): TabsState;
  subscribe(listener: () => void): () => void;

  /** Refresh the on-disk state of the open document before applying a proposed edit. */
  refreshDisk(id: number): Promise<boolean>;
  /** Commit an authorized disk write and update any open panes of the same document. */
  writeFolderEdit(
    root: string,
    edit: FolderDocumentEdit,
    changeEditor: (editor: MintEditor) => boolean,
  ): Promise<boolean>;

  /** Once the document shows, select a line range or move to a linked heading. */
  openDocument(path: string, select?: DocumentLocation): Promise<void>;
  /** Follow an anchor in the currently open tab, including an untitled document. */
  revealHeading(id: number, fragment: string): void;
  /** Open a tab with a new, empty, untitled document. Returns the tab's id. */
  newDocument(): number;
  /**
   * Open a tab showing unsaved `text` for the document at `path` (e.g. work
   * recovered after a crash), without reading the file; `null` restores an
   * untitled document. If the document is already open its tab is focused
   * instead. Returns the tab's id.
   */
  restoreDocument(path: string | null, text: string): number;
  activate(id: number): void;
  /** Split this tab, or open its previewed target alongside it. */
  openInOtherPane(id: number, preview?: { path: string | null; fragment?: string }): void;
  focusOtherPane(): void;
  closeReferencePane(): Promise<void>;
  activateNext(): void;
  activatePrevious(): void;
  /** Let a tab finish an operation that needs review before its editor is removed. */
  registerCloseGuard(id: number, guard: () => Promise<boolean>): () => void;
  /** Close a tab, asking first if it has unsaved changes. Resolves to whether it closed. */
  close(id: number): Promise<boolean>;
  /** Close every tab (e.g. before the window closes). Resolves to false if the user cancelled. */
  closeAll(): Promise<boolean>;
  /** Save the tab's document; an untitled one asks where first. Resolves to whether it was saved. */
  save(id: number): Promise<boolean>;
  /** Ask where to save the tab's document, save it there, and let the tab follow it. */
  saveAs(id: number): Promise<boolean>;
  /** The tab's live text, or `null` if its editor is not mounted. */
  getText(id: number): string | null;
  /** Last disk text the tab synchronized with or explicitly accepted as its save baseline. */
  getDiskBaseline(id: number): string | undefined;
  /** Settle a conflict with the document on disk. */
  resolveConflict(id: number, choice: ConflictChoice): void;
  /** Hide the notice about a document that was deleted or moved (the tab stays unsaved). */
  dismissExternal(id: number): void;

  /** A file or directory was renamed: tabs of documents at or under `from` follow it to `to`. */
  pathRenamed(from: string, to: string): void;
  /**
   * A file or directory was moved to the trash: tabs of documents at or under
   * it close, except those with unsaved changes (saving them restores the file).
   */
  pathTrashed(path: string): void;

  /** The editor of a tab, once its view has mounted. */
  editor(id: number): MintEditor | null;
  /** Called by a tab's editor view as it mounts (`editor`) and unmounts (`null`). */
  attachEditor(id: number, editor: MintEditor | null): void;
  /** Called by a tab's editor view on every text change. */
  markChanged(id: number, fromHistory?: boolean): void;
}

export function createTabStore({ platform, askUnsaved, askSavePath }: TabStoreOptions): TabStore {
  let state: TabsState = {
    tabs: [],
    activeId: null,
    selected: { primary: null, reference: null },
    error: null,
  };
  const listeners = new Set<() => void>();
  const editors = new Map<number, MintEditor>();
  /** Bumped on every change, so a save can tell whether edits arrived meanwhile. */
  const versions = new Map<number, number>();
  /** Version at the last load or save: the tab has edits of its own when its version differs. */
  const cleanVersions = new Map<number, number>();
  /** The text the document had on disk when MINT last read or wrote it. */
  const diskTexts = new Map<number, string>();
  /** Bumped when a save starts, so a disk check that overlaps a save is discarded. */
  const saveEpochs = new Map<number, number>();
  /** Tail of each tab’s save queue, including any outstanding Save As dialog. */
  const savesInFlight = new Map<number, Promise<boolean>>();
  const folderWrites = new Set<number>();
  /** Tabs whose document changed while they were saving: check again afterwards. */
  const recheck = new Set<number>();
  const unwatchers = new Map<number, Promise<() => void>>();
  /** Set while the store itself replaces a tab's text, so the change does not count as an edit. */
  let reloading: number | null = null;
  /** Paths being read, so a double open does not create two tabs. */
  const reservedPaths = new Map<string, Promise<boolean>>();
  const opening = new Map<string, Promise<void>>();
  /** Ranges to select in tabs whose editor has not mounted yet. */
  const pendingSelections = new Map<number, DocumentLocation>();
  const closeGuards = new Map<number, Set<() => Promise<boolean>>>();

  async function canCloseTab(id: number) {
    for (const guard of closeGuards.get(id) ?? []) {
      if (!(await guard())) return false;
    }
    return true;
  }
  let nextId = 1;
  /** Numbers untitled documents of this window (Untitled, Untitled 2, …). */
  let nextUntitled = 1;

  function set(next: Partial<TabsState>) {
    let tabs = next.tabs ?? state.tabs;
    if (tabs.length && !tabs.some((tab) => tab.pane === "primary")) {
      tabs = tabs.map((tab) => ({ ...tab, pane: "primary" }));
    }
    const activeId = next.activeId === undefined ? state.activeId : next.activeId;
    const selected = { ...(next.selected ?? state.selected) };
    for (const pane of ["primary", "reference"] as const) {
      const members = tabs.filter((tab) => tab.pane === pane);
      selected[pane] =
        members.find((tab) => tab.id === activeId)?.id ??
        members.find((tab) => tab.id === selected[pane])?.id ??
        members.at(-1)?.id ??
        null;
    }
    state = { ...state, ...next, tabs, selected };
    for (const listener of listeners) listener();
  }

  function documentTab(id: number) {
    return state.tabs.find((t) => t.documentId === id);
  }

  function documentEditor(id: number) {
    const tab = state.tabs.find((t) => t.documentId === id && editors.has(t.id));
    return tab ? editors.get(tab.id) : undefined;
  }

  function documentId(id: number) {
    return state.tabs.find((t) => t.id === id)?.documentId ?? id;
  }

  function updateTab(id: number, patch: Partial<Tab>) {
    set({ tabs: state.tabs.map((t) => (t.documentId === id ? { ...t, ...patch } : t)) });
  }

  function activePane(): Pane {
    return state.tabs.find((tab) => tab.id === state.activeId)?.pane ?? "primary";
  }

  function step(offset: number) {
    const { activeId } = state;
    const tabs = state.tabs.filter((tab) => tab.pane === activePane());
    if (tabs.length < 2) return;
    const index = tabs.findIndex((t) => t.id === activeId);
    const target = tabs[(index + offset + tabs.length) % tabs.length];
    if (target) set({ activeId: target.id });
  }

  function reveal(id: number, range: DocumentLocation) {
    const editor = editors.get(id);
    if (state.activeId !== id || !editor) return;
    if ("citation" in range) {
      const match = locateCitation(range.citation, editor.getText());
      if (!match) {
        set({ error: { kind: "staleCitation" } });
        return;
      }
      editor.setSelection({ anchor: match.from, head: match.to, scrollIntoView: true });
      editor.focus();
      return;
    }
    if ("sourceFrom" in range) {
      editor.setSelection({ anchor: range.sourceFrom, head: range.sourceTo, scrollIntoView: true });
      editor.focus();
      return;
    }
    if ("fragment" in range) {
      const matches = matchingHeadings(editor.getOutline(), range.fragment);
      const heading = matches[0];
      if (!heading || matches.length > 1) {
        set({
          error: {
            kind: heading ? "ambiguousHeading" : "missingHeading",
            fragment: range.fragment,
          },
        });
        return;
      }
      editor.setSelection({ anchor: heading.from, scrollIntoView: "start" });
      editor.focus();
      return;
    }
    const text = editor.getText();
    const start = startOfMatch(text, range);
    if (start === null) {
      set({ error: { kind: "staleSearchResult" } });
      return;
    }
    const clamp = (offset: number) => Math.min(start + offset, text.length);
    editor.setSelection({
      anchor: clamp(range.from),
      head: clamp(range.to),
      scrollIntoView: true,
    });
    editor.focus();
  }

  /** Apply navigation before the next keystroke, including when opening a new editor. */
  function selectWhenMounted(id: number, select: DocumentLocation) {
    if (editors.has(id)) reveal(id, select);
    else pendingSelections.set(id, select);
  }

  function showInPane(tab: Tab, pane: Pane, selected = state.selected) {
    const existing = state.tabs.find((t) => t.documentId === tab.documentId && t.pane === pane);
    if (existing) {
      if (state.activeId !== existing.id) set({ activeId: existing.id });
      return existing.id;
    }
    const view = { ...tab, id: nextId++, pane };
    set({ tabs: [...state.tabs, view], activeId: view.id, selected });
    return view.id;
  }

  async function read(path: string, pane?: Pane) {
    try {
      const text = await platform.readTextFile(path);
      const existing = state.tabs.find((t) => t.path === path);
      if (existing) {
        set({ activeId: existing.id, error: null });
        return;
      }
      const tab: Tab = {
        documentId: nextId,
        document: new SharedDocument(),
        id: nextId++,
        pane: pane ?? activePane(),
        path,
        untitled: null,
        text,
        dirty: false,
        external: null,
      };
      versions.set(tab.id, 0);
      cleanVersions.set(tab.id, 0);
      diskTexts.set(tab.id, text);
      saveEpochs.set(tab.id, 0);
      watch(tab.id, path);
      set({ tabs: [...state.tabs, tab], activeId: tab.id, error: null });
    } catch (e) {
      set({ error: { kind: "open", path, reason: reasonOf(e) } });
    }
  }

  async function openDocument(path: string, select?: DocumentLocation, pane?: Pane) {
    if (state.error) set({ error: null });
    const reservation = reservedPaths.get(path);
    if (reservation) await reservation;
    let tab = state.tabs.find((t) => t.path === path);
    if (!tab) {
      let pending = opening.get(path);
      if (!pending) {
        pending = read(path, pane).finally(() => opening.delete(path));
        opening.set(path, pending);
      }
      await pending;
      tab = state.tabs.find((t) => t.path === path);
      if (!tab) return;
    }
    const id = showInPane(tab, pane ?? tab.pane);
    if (select) selectWhenMounted(id, select);
  }

  /** Watch the tab's document for changes by other programs (replacing any earlier watch). */
  function watch(id: number, path: string) {
    unwatch(id);
    unwatchers.set(
      id,
      platform
        .watchFile(path, () => void checkDisk(id))
        .catch((e: unknown) => {
          // The tab still works, but the user must know changes on disk go unnoticed.
          set({ error: { kind: "watch", path, reason: reasonOf(e) } });
          return () => {};
        }),
    );
  }

  function unwatch(id: number) {
    const stop = unwatchers.get(id);
    unwatchers.delete(id);
    void stop?.then((f) => f());
  }

  function hasOwnEdits(id: number) {
    return versions.get(id) !== cleanVersions.get(id);
  }

  function markClean(id: number, diskText: string) {
    diskTexts.set(id, diskText);
    cleanVersions.set(id, versions.get(id) ?? 0);
    updateTab(id, { dirty: false, external: null });
  }

  /** Put the disk text into the tab's editor; the selection stays near the text around it. */
  function loadDiskText(id: number, diskText: string) {
    const editor = documentEditor(id);
    if (!editor) return;
    if (editor.getText() !== diskText) {
      reloading = id;
      try {
        editor.replaceText(diskText);
      } finally {
        reloading = null;
      }
    }
    markClean(id, diskText);
  }

  /** Compare disk with the tab. Return false if the read needs to be retried. */
  async function checkDisk(id: number) {
    if (savesInFlight.has(id)) {
      recheck.add(id);
      return false;
    }
    const tab = documentTab(id);
    if (!tab || tab.path === null) return true;
    const epoch = saveEpochs.get(id);
    let diskText: string | null;
    try {
      diskText = await platform.readTextFile(tab.path);
    } catch {
      diskText = null;
    }
    const current = documentTab(id);
    if (!current || current.path !== tab.path) return false;
    if (saveEpochs.get(id) !== epoch || savesInFlight.has(id)) {
      // A save overlapped the read: what was read may already be stale.
      recheck.add(id);
      if (!savesInFlight.has(id)) void runRecheck(id);
      return false;
    }

    if (diskText === null) {
      if (current.external?.kind !== "missing") {
        // Closing the tab now would lose the text, so it counts as unsaved.
        updateTab(id, { dirty: true, external: { kind: "missing" } });
      }
      return true;
    }
    // MINT's own save, or a change that left the content as it was.
    if (diskText === diskTexts.get(id) && current.external?.kind !== "missing") return true;

    if (!hasOwnEdits(id)) {
      loadDiskText(id, diskText);
    } else if (documentEditor(id)?.getText() === diskText) {
      markClean(id, diskText);
    } else {
      updateTab(id, { external: { kind: "conflict", diskText } });
    }
    return true;
  }

  /** Snapshot this request now. A queued Save follows the path established by the preceding Save As. */
  function save(id: number, choosePath: boolean): Promise<boolean> {
    const folderWrite = folderWrites.has(id) && savesInFlight.get(id);
    if (folderWrite) return folderWrite.then(() => save(id, choosePath));
    const editor = documentEditor(id);
    if (!editor) return Promise.resolve(false);
    const text = editor.getText();
    const version = versions.get(id) ?? 0;

    async function write() {
      const tab = documentTab(id);
      if (!tab) return false;
      const path =
        choosePath || tab.path === null
          ? await askSavePath(
              tab,
              state.tabs.flatMap((t) => (t.path ? [t.path] : [])),
            )
          : tab.path;
      if (path === null || !versions.has(id)) return false;
      if (path !== tab.path) {
        if (
          opening.has(path) ||
          reservedPaths.has(path) ||
          state.tabs.some((t) => t.path === path && t.documentId !== id)
        ) {
          set({ error: { kind: "alreadyOpen", path } });
          return false;
        }
        reservedPaths.set(path, pending);
      }
      try {
        await platform.writeTextFile(path, text);
        let historyError: TabError | null = null;
        try {
          await platform.recordVersion(path, text);
        } catch (e) {
          historyError = { kind: "history", path, reason: reasonOf(e) };
        }
        if (!versions.has(id)) return true;
        diskTexts.set(id, text);
        cleanVersions.set(id, version);
        const moved = path !== tab.path;
        updateTab(id, {
          dirty: versions.get(id) !== version,
          external: null,
          ...(moved ? { path, untitled: null } : {}),
        });
        if (moved) watch(id, path);
        set({ error: historyError });
        return true;
      } catch (e) {
        if (versions.has(id)) set({ error: { kind: "save", path, reason: reasonOf(e) } });
        return false;
      } finally {
        if (reservedPaths.get(path) === pending) reservedPaths.delete(path);
      }
    }

    saveEpochs.set(id, (saveEpochs.get(id) ?? 0) + 1);
    const previous = savesInFlight.get(id) ?? Promise.resolve();
    const pending: Promise<boolean> = previous.then(write, write).finally(() => {
      if (savesInFlight.get(id) !== pending) return;
      savesInFlight.delete(id);
      void runRecheck(id);
    });
    savesInFlight.set(id, pending);
    return pending;
  }

  async function runRecheck(id: number) {
    if (!recheck.delete(id)) return;
    await checkDisk(id);
  }

  const store: TabStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async refreshDisk(id) {
      const document = documentId(id);
      // A watcher can defer to a later check. An edit needs a completed check before it applies.
      while (state.tabs.some((tab) => tab.id === id)) {
        await savesInFlight.get(document);
        if (await checkDisk(document)) {
          return state.tabs.some((tab) => tab.id === id && !tab.external);
        }
      }
      return false;
    },

    openDocument,

    revealHeading(id, fragment) {
      const editor = editors.get(id);
      if (editor) {
        set({ error: null });
        reveal(id, { fragment });
      }
    },

    newDocument() {
      const tab: Tab = {
        documentId: nextId,
        document: new SharedDocument(),
        id: nextId++,
        pane: activePane(),
        path: null,
        untitled: nextUntitled++,
        text: "",
        dirty: false,
        external: null,
      };
      versions.set(tab.id, 0);
      cleanVersions.set(tab.id, 0);
      saveEpochs.set(tab.id, 0);
      set({ tabs: [...state.tabs, tab], activeId: tab.id });
      return tab.id;
    },

    restoreDocument(path, text) {
      const existing = path === null ? undefined : state.tabs.find((t) => t.path === path);
      if (existing) {
        set({ activeId: existing.id });
        return existing.id;
      }
      const untitled = path === null ? nextUntitled++ : null;
      const tab: Tab = {
        documentId: nextId,
        document: new SharedDocument(),
        id: nextId++,
        pane: activePane(),
        path,
        untitled,
        text,
        dirty: true,
        external: null,
      };
      // Unsaved work: the tab has edits of its own, so a change on disk is a conflict.
      versions.set(tab.id, 0);
      cleanVersions.set(tab.id, -1);
      saveEpochs.set(tab.id, 0);
      set({ tabs: [...state.tabs, tab], activeId: tab.id });
      if (path === null) return tab.id;
      watch(tab.id, path);
      // What the disk holds now is the baseline, so only later changes count as external.
      const { id } = tab;
      void platform
        .readTextFile(path)
        .then((diskText) => {
          if (!diskTexts.has(id) && documentTab(id)) diskTexts.set(id, diskText);
        })
        .catch((e: unknown) => {
          // Without a baseline, the next change on disk is compared with nothing and reported as a conflict.
          console.warn(`MINT: cannot read ${path} to compare it with the restored text`, e);
        });
      return tab.id;
    },

    activate(id) {
      if (state.tabs.some((t) => t.id === id)) set({ activeId: id });
    },
    openInOtherPane(id, preview) {
      const tab = state.tabs.find((item) => item.id === id);
      if (!tab) return;
      const pane = tab.pane === "primary" ? "reference" : "primary";
      if (preview) {
        const location = preview.fragment
          ? { fragment: preview.fragment }
          : { sourceFrom: 0, sourceTo: 0 };
        if (preview.path) void openDocument(preview.path, location, pane);
        else selectWhenMounted(showInPane(tab, pane), location);
        return;
      }
      const neighbour = state.tabs.findLast((t) => t.pane === tab.pane && t.id !== id);
      const viewId = showInPane(tab, pane, {
        ...state.selected,
        [tab.pane]: neighbour?.id ?? id,
      });
      editors.get(viewId)?.focus();
    },
    focusOtherPane() {
      const id = state.selected[activePane() === "primary" ? "reference" : "primary"];
      if (id !== null) {
        store.activate(id);
        editors.get(id)?.focus();
      }
    },
    async closeReferencePane() {
      for (const tab of state.tabs) {
        if (
          tab.pane === "reference" &&
          state.tabs.some(
            ({ pane, documentId }) => pane === "primary" && documentId === tab.documentId,
          )
        ) {
          if (!(await canCloseTab(tab.id))) return;
        }
      }
      const id = state.selected.primary;
      if (id === null || state.selected.reference === null) return;
      const primary = new Set(
        state.tabs.filter((t) => t.pane === "primary").map((t) => t.documentId),
      );
      const tabs = state.tabs.filter((t) => t.pane === "primary" || !primary.has(t.documentId));
      set({ tabs: tabs.map((tab) => ({ ...tab, pane: "primary" })), activeId: id });
      editors.get(id)?.focus();
    },
    activateNext: () => step(1),
    activatePrevious: () => step(-1),
    registerCloseGuard(id, guard) {
      const guards = closeGuards.get(id) ?? new Set();
      guards.add(guard);
      closeGuards.set(id, guards);
      return () => {
        guards.delete(guard);
        if (guards.size === 0 && closeGuards.get(id) === guards) closeGuards.delete(id);
      };
    },

    async close(id) {
      if (!(await canCloseTab(id))) return false;
      const tab = state.tabs.find((t) => t.id === id);
      if (!tab) return true;
      const lastView = !state.tabs.some((t) => t.id !== id && t.documentId === tab.documentId);
      if (lastView && tab.dirty) {
        set({ activeId: id });
        const choice = await askUnsaved(tab);
        if (choice === "cancel") return false;
        if (choice === "save") {
          if (!(await store.save(id))) return false;
          // Edits made while writing still need a decision before this tab can close.
          if (state.tabs.find((t) => t.id === id)?.dirty) return false;
        }
      }
      const index = state.tabs.findIndex((t) => t.id === id);
      const tabs = state.tabs.filter((t) => t.id !== id);
      let { activeId } = state;
      if (activeId === id) {
        const neighbours = [...tabs.slice(index), ...tabs.slice(0, index).reverse()];
        activeId =
          neighbours.find((item) => item.pane === tab.pane)?.id ??
          state.selected[tab.pane === "primary" ? "reference" : "primary"];
      }
      editors.delete(id);
      // Re-check after async unsaved prompt/save in case a split view was opened meanwhile.
      const stillOpen = tabs.some((t) => t.documentId === tab.documentId);
      if (!stillOpen) {
        versions.delete(tab.documentId);
        cleanVersions.delete(tab.documentId);
        diskTexts.delete(tab.documentId);
        saveEpochs.delete(tab.documentId);
        recheck.delete(tab.documentId);
        unwatch(tab.documentId);
      }
      pendingSelections.delete(id);
      set({ tabs, activeId });
      return true;
    },

    async closeAll() {
      for (const tab of [...state.tabs]) {
        if (!(await store.close(tab.id))) return false;
      }
      return true;
    },

    save: (id) => save(documentId(id), false),
    saveAs: (id) => save(documentId(id), true),

    async writeFolderEdit(root, edit, changeEditor) {
      const id = state.tabs.find(({ path }) => path === edit.from)?.documentId;
      if (id !== undefined && savesInFlight.has(id)) return false;
      if (
        (edit.from !== edit.to || edit.before === undefined) &&
        state.tabs.some(({ path }) => path === edit.to)
      )
        return false;
      const write = async () => {
        await platform.applyFolderDocumentEdit(root, edit);
        if (id !== undefined && documentTab(id)?.path === edit.from) {
          const editor = documentEditor(id);
          if (editor) {
            const synchronized = changeEditor(editor);
            const live = editor.getText();
            if (edit.after === undefined) {
              if (synchronized) {
                markClean(id, live);
                recheck.delete(id);
                store.pathTrashed(edit.from);
              }
            } else if (live === edit.after) {
              markClean(id, edit.after);
            } else if (synchronized) {
              diskTexts.set(id, edit.after);
              updateTab(id, { dirty: true, external: null });
            } else {
              updateTab(id, { dirty: true, external: { kind: "conflict", diskText: edit.after } });
            }
          }
        }
        if (edit.from !== edit.to) store.pathRenamed(edit.from, edit.to);
        if (edit.after !== undefined) {
          try {
            await platform.recordVersion(edit.to, edit.after);
          } catch (e) {
            set({ error: { kind: "history", path: edit.to, reason: reasonOf(e) } });
          }
        }
        return true;
      };
      if (id === undefined) return write();
      folderWrites.add(id);
      saveEpochs.set(id, (saveEpochs.get(id) ?? 0) + 1);
      recheck.add(id);
      const pending = Promise.resolve()
        .then(write)
        .finally(() => {
          folderWrites.delete(id);
          savesInFlight.delete(id);
          void runRecheck(id);
        });
      savesInFlight.set(
        id,
        pending.catch(() => false),
      );
      return pending;
    },

    getText: (id) => documentEditor(documentId(id))?.getText() ?? null,
    getDiskBaseline: (id) => diskTexts.get(documentId(id)),

    resolveConflict(id, choice) {
      const tab = state.tabs.find((t) => t.id === id);
      if (tab?.external?.kind !== "conflict") return;
      const { diskText } = tab.external;
      if (choice === "loadDisk") {
        loadDiskText(tab.documentId, diskText);
      } else {
        // The next save overwrites the disk; until then this disk text is known.
        diskTexts.set(tab.documentId, diskText);
        updateTab(tab.documentId, { external: null });
      }
    },

    dismissExternal(id) {
      updateTab(documentId(id), { external: null });
    },

    pathRenamed(from, to) {
      const before = state.tabs;
      set({
        tabs: state.tabs.map((t) =>
          t.path === null ? t : { ...t, path: rebasePath(t.path, from, to) },
        ),
      });
      for (const tab of new Map(state.tabs.map((t) => [t.documentId, t])).values()) {
        if (tab.path !== null && before.find((t) => t.id === tab.id)?.path !== tab.path) {
          watch(tab.documentId, tab.path);
          void checkDisk(tab.documentId);
        }
      }
    },

    pathTrashed(path) {
      for (const tab of state.tabs) {
        if (tab.path !== null && isWithin(tab.path, path) && !tab.dirty) void store.close(tab.id);
      }
    },
    editor: (id) => editors.get(id) ?? null,

    attachEditor(id, editor) {
      if (!editor) {
        editors.delete(id);
        return;
      }
      editors.set(id, editor);
      const select = pendingSelections.get(id);
      pendingSelections.delete(id);
      if (select) reveal(id, select);
    },

    markChanged(viewId, fromHistory = false) {
      const id = documentId(viewId);
      if (reloading === id) return;
      versions.set(id, (versions.get(id) ?? 0) + 1);
      const tab = documentTab(id);
      const clean =
        fromHistory &&
        diskTexts.has(id) &&
        tab?.external?.kind !== "missing" &&
        editors.get(viewId)?.getText() === diskTexts.get(id);
      if (clean) cleanVersions.set(id, versions.get(id) ?? 0);
      if (tab && tab.dirty === clean) updateTab(id, { dirty: !clean });
    },
  };
  return store;
}
