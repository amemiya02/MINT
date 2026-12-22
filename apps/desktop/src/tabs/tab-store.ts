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
  /** Where `text` starts in the line if it is only a part of it. */
  readonly offset?: number;
  /** Folder search counts line feeds. Markdown also counts a standalone carriage return. */
  readonly lineEndings?: "lf" | "markdown";
  /** 1-based line number. */
  readonly line: number;
  /** `[from, to)` as UTF-16 offsets into `text`, or into the line without one. */
  readonly from: number;
  readonly to: number;
}

/** A folder text hit can move while the open draft is edited. Prefer its reported line,
 * then accept a unique occurrence of the same line in the draft. */
function startOfMatch(text: string, range: LineRange): number | null {
  const markdown = range.lineEndings === "markdown";
  const { text: expected, offset = 0 } = range;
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
      if (range.offset !== undefined) {
        matched = text.startsWith(expected, start + offset);
      } else if (trimmedEnd - start === expected.length) {
        matched = expected.length === 0 || text.slice(start, trimmedEnd) === expected;
      }
    }
    if (matched) {
      if (lineNumber === range.line) return start + offset;
      candidate = start + offset;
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
  /** What went wrong and still matters, oldest first. */
  readonly errors: readonly TabError[];
}

export type TabError =
  | { readonly kind: "staleSearchResult" }
  | { readonly kind: "staleCitation" }
  | { readonly kind: "alreadyOpen"; readonly path: string }
  | { readonly kind: "missingHeading" | "ambiguousHeading"; readonly fragment: string }
  | { readonly kind: "open"; readonly path: string; readonly reason: string }
  | DocumentError;

/** A problem with one open document, which stays reported whatever happens to the others. */
interface DocumentError {
  /** `watch`: changes other programs make to the document go unnoticed. */
  readonly kind: "save" | "history" | "watch";
  readonly path: string;
  readonly reason: string;
}

function concernsDocument(error: TabError): error is DocumentError {
  return error.kind === "save" || error.kind === "history" || error.kind === "watch";
}

/** Whether `next` takes the place of `error`: one per document and kind, one about going places. */
function replaces(next: TabError, error: TabError) {
  return concernsDocument(next)
    ? concernsDocument(error) && next.kind === error.kind && next.path === error.path
    : !concernsDocument(error);
}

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
  /** Hear of every document or folder that got another path, however it was renamed. */
  onRenamed(listener: (from: string, to: string) => void): () => void;
  dismissError(error: TabError): void;

  /** Refresh the on-disk state of the open document before applying a proposed edit. */
  refreshDisk(id: number): Promise<boolean>;
  /**
   * Change files on disk while no open document at or under `paths` is being saved. Saves asked
   * for meanwhile follow, and go to the path the document has by then.
   */
  changeFiles<T>(paths: readonly string[], change: () => Promise<T>): Promise<T>;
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
   * Show unsaved `text` for the document at `path` (e.g. work recovered after a
   * crash); `null` restores an untitled document. `baseline` is the text the
   * file held when that work began: a file that no longer holds it is reported
   * as a conflict. A document that is already open takes the text as an
   * unsaved change; if it has unsaved changes of its own, the text opens as an
   * untitled document instead. Returns the tab's id.
   */
  restoreDocument(path: string | null, text: string, baseline?: string): number;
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
  /** Whether the user is being asked about a document's changes, or chose to drop them. */
  isClosing(documentId: number): boolean;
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
    errors: [],
  };
  const listeners = new Set<() => void>();
  const renameListeners = new Set<(from: string, to: string) => void>();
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
  /** Documents whose file is being changed by something other than a save. */
  const fileChanges = new Set<number>();
  /** Documents the user has been asked about, until they close or the user goes on writing. */
  const closing = new Set<number>();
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

  function report(error: TabError) {
    set({ errors: [...state.errors.filter((other) => !replaces(error, other)), error] });
  }

  function clearErrors(settled: (error: TabError) => boolean) {
    if (state.errors.some(settled))
      set({ errors: state.errors.filter((error) => !settled(error)) });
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

  /** The selection that shows `target` in the editor's text, or why there is none. */
  function locate(
    editor: MintEditor,
    target: DocumentLocation,
  ): Parameters<MintEditor["setSelection"]>[0] | TabError {
    if ("sourceFrom" in target)
      return { anchor: target.sourceFrom, head: target.sourceTo, scrollIntoView: true };
    if ("fragment" in target) {
      const { fragment } = target;
      const [heading, another] = matchingHeadings(editor.getOutline(), fragment);
      if (!heading || another)
        return { kind: heading ? "ambiguousHeading" : "missingHeading", fragment };
      return { anchor: heading.from, scrollIntoView: "start" };
    }
    const text = editor.getText();
    if ("citation" in target) {
      const match = locateCitation(target.citation, text);
      if (!match) return { kind: "staleCitation" };
      return { anchor: match.from, head: match.to, scrollIntoView: true };
    }
    const start = startOfMatch(text, target);
    if (start === null) return { kind: "staleSearchResult" };
    const clamp = (offset: number) => Math.min(start + offset, text.length);
    return { anchor: clamp(target.from), head: clamp(target.to), scrollIntoView: true };
  }

  function reveal(id: number, target: DocumentLocation) {
    const editor = editors.get(id);
    if (state.activeId !== id || !editor) return;
    const found = locate(editor, target);
    if ("kind" in found) return report(found);
    editor.setSelection(found);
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

  /** Open a tab for a document no tab shows yet; `unsaved` text counts as an edit of its own. */
  function addTab(path: string | null, text: string, unsaved = false, pane = activePane()) {
    const id = nextId++;
    versions.set(id, 0);
    cleanVersions.set(id, unsaved ? -1 : 0);
    saveEpochs.set(id, 0);
    if (path !== null) watch(id, path);
    const tab: Tab = {
      documentId: id,
      document: new SharedDocument(),
      id,
      pane,
      path,
      untitled: path === null ? nextUntitled++ : null,
      text,
      dirty: unsaved,
      external: null,
    };
    set({ tabs: [...state.tabs, tab], activeId: id });
    return id;
  }

  async function read(path: string, pane?: Pane) {
    try {
      const text = await platform.readTextFile(path);
      const existing = state.tabs.find((t) => t.path === path);
      if (existing) {
        set({ activeId: existing.id });
        return;
      }
      diskTexts.set(addTab(path, text, false, pane), text);
    } catch (e) {
      report({ kind: "open", path, reason: reasonOf(e) });
    }
  }

  /** Tabs are keyed by the path as stored on disk, so two spellings of it share one tab. */
  function storedPath(path: string) {
    // A path that cannot be resolved cannot be read either, and reading it reports why.
    return platform.resolveDocumentPath(path).catch(() => path);
  }

  async function openDocument(requested: string, select?: DocumentLocation, pane?: Pane) {
    clearErrors((error) => !concernsDocument(error));
    const known = state.tabs.some((t) => t.path === requested);
    const path = known ? requested : await storedPath(requested);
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

  /** Show only `tabs`, and forget what the store kept for the views and documents left out. */
  function showTabs(tabs: readonly Tab[], activeId: number | null) {
    const closed = new Set<string | null>();
    for (const { id, documentId, path } of state.tabs) {
      if (tabs.some((tab) => tab.id === id)) continue;
      editors.delete(id);
      pendingSelections.delete(id);
      if (tabs.some((tab) => tab.documentId === documentId)) continue;
      versions.delete(documentId);
      cleanVersions.delete(documentId);
      diskTexts.delete(documentId);
      saveEpochs.delete(documentId);
      recheck.delete(documentId);
      unwatch(documentId);
      closed.add(path);
    }
    const errors = state.errors.filter(
      (error) => !(concernsDocument(error) && closed.has(error.path)),
    );
    set({ tabs, activeId, errors });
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
          report({ kind: "watch", path, reason: reasonOf(e) });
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
    // MINT's own save, or a change that left the content as it was or put it back.
    if (diskText === diskTexts.get(id) && current.external?.kind !== "missing") {
      if (current.external) updateTab(id, { external: null });
      return true;
    }

    if (!hasOwnEdits(id)) {
      loadDiskText(id, diskText);
    } else if ((documentEditor(id)?.getText() ?? current.text) === diskText) {
      markClean(id, diskText);
    } else {
      updateTab(id, { external: { kind: "conflict", diskText } });
    }
    return true;
  }

  /** Snapshot this request now. A queued Save follows the path established by the preceding Save As. */
  function save(id: number, choosePath: boolean): Promise<boolean> {
    const fileChange = fileChanges.has(id) && savesInFlight.get(id);
    if (fileChange) return fileChange.then(() => save(id, choosePath));
    const editor = documentEditor(id);
    if (!editor) return Promise.resolve(false);
    const text = editor.getText();
    const version = versions.get(id) ?? 0;

    async function write() {
      const tab = documentTab(id);
      if (!tab) return false;
      let path = choosePath ? null : tab.path;
      // Replacing whatever a chosen file holds was confirmed in the save dialog. Everywhere else
      // a file that no longer holds the text MINT last saw there is a conflict.
      const expected = path === null ? null : (diskTexts.get(id) ?? "");
      if (path === null) {
        const chosen = await askSavePath(
          tab,
          state.tabs.flatMap((t) => (t.path ? [t.path] : [])),
        );
        path = chosen && (await storedPath(chosen));
      }
      if (path === null || !versions.has(id)) return false;
      if (path !== tab.path) {
        if (
          opening.has(path) ||
          reservedPaths.has(path) ||
          state.tabs.some((t) => t.path === path && t.documentId !== id)
        ) {
          report({ kind: "alreadyOpen", path });
          return false;
        }
        reservedPaths.set(path, pending);
      }
      try {
        if ((await platform.saveDocument(path, text, expected)) === "conflict") {
          // Compare again once this save is over, to show the user what the file holds now.
          // A file that cannot be read would look deleted there, so report the reason here.
          await platform.readTextFile(path);
          recheck.add(id);
          return false;
        }
        const moved = path !== tab.path;
        // Only a file that exists has a stored spelling, so a new one is looked up once written.
        const savedPath = moved ? await storedPath(path) : path;
        const versionRecorded = await recordVersion(savedPath, text);
        if (!versions.has(id)) return true;
        diskTexts.set(id, text);
        cleanVersions.set(id, version);
        updateTab(id, {
          dirty: versions.get(id) !== version,
          external: null,
          ...(moved ? { path: savedPath, untitled: null } : {}),
        });
        if (moved) watch(id, savedPath);
        const paths = [tab.path, path, savedPath];
        clearErrors(
          (error) =>
            (error.kind === "save" && paths.includes(error.path)) ||
            (error.kind === "history" && paths.includes(error.path) && versionRecorded) ||
            (error.kind === "alreadyOpen" && moved),
        );
        return true;
      } catch (e) {
        if (versions.has(id)) report({ kind: "save", path, reason: reasonOf(e) });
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

  /** Keep a version of what was just written. The document is saved even if this fails. */
  async function recordVersion(path: string, text: string) {
    try {
      await platform.recordVersion(path, text);
      return true;
    } catch (e) {
      report({ kind: "history", path, reason: reasonOf(e) });
      return false;
    }
  }

  /** Run `change` in the save queue of these documents: after the saves before it, and before any later one. */
  async function betweenSaves<T>(ids: readonly number[], change: () => Promise<T>): Promise<T> {
    while (ids.some((id) => savesInFlight.has(id)))
      await Promise.all(ids.map((id) => savesInFlight.get(id)));
    const pending = Promise.resolve()
      .then(change)
      .finally(() => {
        for (const id of ids) {
          fileChanges.delete(id);
          savesInFlight.delete(id);
          void runRecheck(id);
        }
      });
    const settled = pending.then(
      () => true,
      () => false,
    );
    for (const id of ids) {
      fileChanges.add(id);
      saveEpochs.set(id, (saveEpochs.get(id) ?? 0) + 1);
      recheck.add(id);
      savesInFlight.set(id, settled);
    }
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
    onRenamed(listener) {
      renameListeners.add(listener);
      return () => renameListeners.delete(listener);
    },
    dismissError: (dismissed) => clearErrors((error) => error === dismissed),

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
        clearErrors((error) => !concernsDocument(error));
        reveal(id, { fragment });
      }
    },

    newDocument: () => addTab(null, ""),

    restoreDocument(path, text, baseline) {
      const existing = path === null ? undefined : state.tabs.find((t) => t.path === path);
      if (existing) {
        const { documentId } = existing;
        const editor = documentEditor(documentId);
        if ((editor?.getText() ?? existing.text) !== text) {
          if (hasOwnEdits(documentId)) return store.restoreDocument(null, text);
          if (editor) {
            editor.replaceText(text);
          } else {
            cleanVersions.set(documentId, -1);
            updateTab(documentId, { text, dirty: true });
          }
          if (baseline !== undefined) diskTexts.set(documentId, baseline);
          void checkDisk(documentId);
        }
        set({ activeId: existing.id });
        return existing.id;
      }
      // Unsaved work: the tab has edits of its own, so a change on disk is a conflict.
      const id = addTab(path, text, true);
      if (path !== null) {
        if (baseline !== undefined) diskTexts.set(id, baseline);
        void checkDisk(id);
      }
      return id;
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
      /** Views of a document that the primary pane shows too; the others move there. */
      const doubled = (tab: Tab) =>
        tab.pane === "reference" &&
        state.tabs.some((t) => t.pane === "primary" && t.documentId === tab.documentId);
      for (const tab of state.tabs.filter(doubled)) if (!(await canCloseTab(tab.id))) return;
      const id = state.selected.primary;
      if (id === null || state.selected.reference === null) return;
      const tabs = state.tabs.filter((tab) => !doubled(tab));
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

    isClosing: (id) => closing.has(id),

    async close(id) {
      if (!(await canCloseTab(id))) return false;
      const tab = state.tabs.find((t) => t.id === id);
      if (!tab) return true;
      const lastView = !state.tabs.some((t) => t.id !== id && t.documentId === tab.documentId);
      if (lastView && tab.dirty) {
        set({ activeId: id });
        closing.add(tab.documentId);
        const choice = await askUnsaved(tab).finally(() => closing.delete(tab.documentId));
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
      showTabs(tabs, activeId);
      return true;
    },

    async closeAll() {
      const unsaved = new Set(state.tabs.filter((t) => t.dirty).map((t) => t.documentId));
      const toSave: number[] = [];
      /** The version of each document whose changes the user chose to drop. */
      const discarded = new Map<number, number | undefined>();
      try {
        for (const id of unsaved) {
          const tab = documentTab(id);
          if (!tab?.dirty) continue;
          set({ activeId: tab.id });
          closing.add(id);
          const choice = await askUnsaved(tab);
          if (choice === "cancel") return false;
          if (choice === "save") toSave.push(id);
          else discarded.set(id, versions.get(id));
        }
        // Confirming here can end a temporary session, so it comes after every question that a
        // Cancel can still answer without consequences.
        for (const tab of [...state.tabs]) if (!(await canCloseTab(tab.id))) return false;
        for (const id of toSave) if (documentTab(id) && !(await save(id, false))) return false;
        const undecided = (tab: Tab) =>
          tab.dirty &&
          (!discarded.has(tab.documentId) ||
            discarded.get(tab.documentId) !== versions.get(tab.documentId));
        // Edits made meanwhile still need a decision before their tab can close.
        if (state.tabs.some(undecided)) return false;
        showTabs([], null);
        return true;
      } finally {
        for (const id of unsaved) closing.delete(id);
      }
    },

    save: (id) => save(documentId(id), false),
    saveAs: (id) => save(documentId(id), true),

    changeFiles(paths, change) {
      const inside = (tab: Tab) =>
        tab.path !== null && paths.some((path) => isWithin(tab.path as string, path));
      return betweenSaves(
        [...new Set(state.tabs.filter(inside).map((tab) => tab.documentId))],
        change,
      );
    },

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
        if (edit.after !== undefined) await recordVersion(edit.to, edit.after);
        return true;
      };
      return betweenSaves(id === undefined ? [] : [id], write);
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
        cleanVersions.set(tab.documentId, -1);
        updateTab(tab.documentId, { external: null });
      }
    },

    dismissExternal(id) {
      const document = documentId(id);
      // No file holds the text any more, so nothing the user undoes makes it saved again.
      if (documentTab(document)?.external?.kind === "missing") diskTexts.delete(document);
      updateTab(document, { external: null });
    },

    pathRenamed(from, to) {
      const before = state.tabs;
      set({
        tabs: state.tabs.map((t) =>
          t.path === null ? t : { ...t, path: rebasePath(t.path, from, to) },
        ),
        errors: state.errors.flatMap((error): TabError[] => {
          if (!concernsDocument(error)) return [error];
          const path = rebasePath(error.path, from, to);
          // The document is about to be watched at its new path, which reports anew.
          return path === error.path ? [error] : error.kind === "watch" ? [] : [{ ...error, path }];
        }),
      });
      for (const tab of new Map(state.tabs.map((t) => [t.documentId, t])).values()) {
        if (tab.path !== null && before.find((t) => t.id === tab.id)?.path !== tab.path) {
          watch(tab.documentId, tab.path);
          void checkDisk(tab.documentId);
        }
      }
      for (const listener of renameListeners) listener(from, to);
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
        !tab?.external &&
        editors.get(viewId)?.getText() === diskTexts.get(id);
      if (clean) cleanVersions.set(id, versions.get(id) ?? 0);
      if (tab && tab.dirty === clean) updateTab(id, { dirty: !clean });
    },
  };
  return store;
}
