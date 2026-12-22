import type { Platform, RecoverySnapshot } from "../platform/platform.ts";
import type { TabStore } from "../tabs/tab-store.ts";

/** How often, at most, the unsaved text of an edited document is copied to the recovery area. */
const intervalMs = 2000;

/** What the user wants done with unsaved work found after a crash. */
export type RecoveryChoice = "restore" | "discard" | "later";

export interface RecoveryOptions {
  readonly platform: Platform;
  readonly store: TabStore;
}

/**
 * Crash recovery for one window. While a document has unsaved changes, its text
 * is copied every few seconds to the recovery area (in the application data
 * directory, never in a working folder); the copy is removed once the document
 * is saved or its tab is closed. Whatever is left there at the next start was
 * not saved, and `offerRestore` offers to bring it back.
 */
export interface Recovery {
  /** Start following the window's tabs. Returns a function that stops. */
  start(): () => void;
  /** Tell recovery that the user edited a tab. */
  edited(id: number): void;
  /**
   * Look for unsaved work left by an earlier run and, if there is any, ask what
   * to do with it. Restored documents open as tabs with unsaved changes.
   */
  offerRestore(
    ask: (documents: readonly (string | null)[]) => Promise<RecoveryChoice>,
  ): Promise<void>;
  /** Resolves once every snapshot write and removal so far has reached the platform. */
  settled(): Promise<void>;
}

/** The contents of a snapshot file. */
interface Snapshot {
  readonly version: 1;
  /** Path of the document the text belongs to; `null` for an untitled document. */
  readonly path: string | null;
  /** The document's full unsaved text. */
  readonly text: string;
  /** What the file held when the text was typed, so a later change to it can be told apart. */
  readonly baseline?: string;
  /** When the snapshot was taken (ms since the epoch). */
  readonly takenAt: number;
}

export function createRecovery({ platform, store }: RecoveryOptions): Recovery {
  // Snapshot ids must not clash with other windows' or earlier runs'.
  const session = crypto.randomUUID();
  const snapshotId = (tabId: number) => `${session}-${tabId}`;
  /** Tabs edited since the last snapshot round. */
  const pending = new Set<number>();
  /** Tabs that currently have a snapshot in the recovery area. */
  const written = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Platform calls run one after another, so a removal never overtakes a write.
  let queue: Promise<unknown> = Promise.resolve();

  /** Resolves to whether the operation succeeded. */
  function enqueue(operation: () => Promise<void>): Promise<boolean> {
    const done = queue.then(operation).then(
      () => true,
      (e: unknown) => {
        console.warn("MINT: recovery area update failed", e);
        return false;
      },
    );
    queue = done;
    return done;
  }

  /** Resolves to whether the tab's unsaved text, if it has any, is in the recovery area. */
  function writeSnapshot(id: number): Promise<boolean> {
    const tab = store.getState().tabs.find((t) => t.documentId === id);
    if (!tab?.dirty) return Promise.resolve(true);
    const snapshot: Snapshot = {
      version: 1,
      path: tab.path,
      // Before its editor mounts, a tab's text is the text it starts from.
      text: store.getText(tab.id) ?? tab.text,
      baseline: store.getDiskBaseline(tab.id),
      takenAt: Date.now(),
    };
    written.add(id);
    return enqueue(() => platform.writeRecoverySnapshot(snapshotId(id), JSON.stringify(snapshot)));
  }

  function takeSnapshots() {
    timer = null;
    for (const id of pending) void writeSnapshot(id);
    pending.clear();
  }

  /** Remove the snapshots of tabs that were saved or closed. */
  function tabsChanged() {
    const { tabs } = store.getState();
    for (const id of written) {
      if (tabs.find((t) => t.documentId === id)?.dirty) continue;
      written.delete(id);
      void enqueue(() => platform.deleteRecoverySnapshot(snapshotId(id)));
    }
  }

  /** Open the snapshot's work again. Resolves to whether this window's copy of it is stored. */
  async function restore({ path, text, baseline }: Snapshot): Promise<boolean> {
    const stored = path && (await platform.resolveDocumentPath(path).catch(() => path));
    const view = store.restoreDocument(stored, text, baseline);
    const tab = store.getState().tabs.find((t) => t.id === view);
    return tab ? writeSnapshot(tab.documentId) : false;
  }

  return {
    start() {
      const unsubscribe = store.subscribe(tabsChanged);
      return () => {
        unsubscribe();
        if (timer !== null) clearTimeout(timer);
        timer = null;
      };
    },

    edited(id) {
      pending.add(id);
      timer ??= setTimeout(takeSnapshots, intervalMs);
    },

    async offerRestore(ask) {
      const found: { id: string; snapshot: Snapshot }[] = [];
      for (const entry of await platform.takeRecoverySnapshots()) {
        const snapshot = parse(entry);
        if (snapshot) found.push({ id: entry.id, snapshot });
        // Unusable leftovers would otherwise be offered again on every start.
        else void enqueue(() => platform.deleteRecoverySnapshot(entry.id));
      }
      if (found.length === 0) return;

      // If several windows had the same document open, the newest text wins. Untitled documents are all distinct.
      const latest = new Map<string, { ids: string[]; snapshot: Snapshot }>();
      for (const { id, snapshot } of found.sort(
        (a, b) => a.snapshot.takenAt - b.snapshot.takenAt,
      )) {
        const key = snapshot.path ?? `untitled:${id}`;
        latest.set(key, { ids: [...(latest.get(key)?.ids ?? []), id], snapshot });
      }

      const choice = await ask([...latest.values()].map(({ snapshot }) => snapshot.path));
      if (choice === "later") return;
      for (const { ids, snapshot } of latest.values()) {
        // Copied under this window's id first, so the work is never out of the recovery area.
        if (choice === "restore" && !(await restore(snapshot))) continue;
        for (const id of ids) void enqueue(() => platform.deleteRecoverySnapshot(id));
      }
      await queue;
    },

    settled: async () => void (await queue),
  };
}

function parse(entry: RecoverySnapshot): Snapshot | null {
  try {
    const value: Partial<Record<keyof Snapshot, unknown>> | null = JSON.parse(entry.contents);
    if (
      value?.version === 1 &&
      (typeof value.path === "string" || value.path === null) &&
      typeof value.text === "string" &&
      ["string", "undefined"].includes(typeof value.baseline) &&
      typeof value.takenAt === "number"
    )
      return value as Snapshot;
  } catch {
    // Not JSON: treated like any other unusable snapshot.
  }
  return null;
}
