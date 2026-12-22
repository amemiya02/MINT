import type { Annotation } from "@mint/editor";
import type { Platform } from "../platform/platform.ts";
import type { Tab, TabStore } from "../tabs/tab-store.ts";

/** How long a typing pause lasts before annotations that moved with the text are saved. */
const quietPeriodMs = 1_000;

function onlyMoved(item: Annotation, previous: Annotation | undefined) {
  return previous?.note === item.note && previous.resolved === item.resolved;
}

/** Connect each open manuscript, including its second pane, to private app data. */
export function createAnnotationStorage(
  platform: Platform,
  store: TabStore,
  onError: (path: string, error: unknown) => void,
) {
  const pending = new Map<string, Promise<void>>();
  const unsaved = new Map<string, Readonly<Record<string, Annotation>>>();

  function queue(path: string, run: () => Promise<void>) {
    const work = (pending.get(path) ?? Promise.resolve())
      .then(run)
      .catch((error: unknown) => onError(path, error))
      .finally(() => {
        if (pending.get(path) === work) pending.delete(path);
      });
    pending.set(path, work);
  }

  function save(path: string, items: readonly Annotation[]) {
    if (items.length === 0) return;
    const changes = Object.fromEntries(items.map((item) => [item.id, item]));
    queue(path, async () => {
      const next = { ...unsaved.get(path), ...changes };
      unsaved.set(path, next);
      await platform.updateAnnotations(path, next);
      unsaved.delete(path);
    });
  }

  /** Saves held back until the author pauses, one for each open manuscript that needs it. */
  const waiting = new Set<() => void>();

  function start() {
    const tracked = new Map<number, ReturnType<typeof track>>();

    function track(tab: Tab) {
      const { annotations } = tab.document;
      let path = tab.path;
      let restoring = false;
      let previous = new Map(annotations.getSnapshot().map((item) => [item.id, item]));
      const moved = new Set<string>();
      let timer: ReturnType<typeof setTimeout> | undefined;

      function flush() {
        clearTimeout(timer);
        waiting.delete(flush);
        const items = annotations.getSnapshot().filter(({ id }) => moved.has(id));
        moved.clear();
        if (path) save(path, items);
      }

      const unsubscribe = annotations.subscribe(() => {
        const items = annotations.getSnapshot();
        const changes = items.filter((item) => previous.get(item.id) !== item);
        const decided = changes.some((item) => !onlyMoved(item, previous.get(item.id)));
        previous = new Map(items.map((item) => [item.id, item]));
        if (!path || restoring || !changes.length) return;
        for (const { id } of changes) moved.add(id);
        clearTimeout(timer);
        if (decided) flush();
        else {
          waiting.add(flush);
          timer = setTimeout(flush, quietPeriodMs);
        }
      });

      function load(location: string) {
        queue(location, async () => {
          const items = await platform.readAnnotations(location);
          if (tracked.get(tab.documentId) !== binding || path !== location) return;
          const current = store.getState().tabs.find((t) => t.documentId === tab.documentId);
          if (!current) return;
          restoring = true;
          try {
            annotations.restore(Object.values(items), store.getText(current.id) ?? current.text);
          } finally {
            restoring = false;
          }
        });
      }

      const binding = {
        stop() {
          flush();
          unsubscribe();
        },
        move(next: string | null) {
          if (next === path) return;
          flush();
          path = next;
          if (!path) return;
          // A first save or Save As carries only the open manuscript's live annotations.
          save(path, annotations.getSnapshot());
        },
      };
      if (path) load(path);
      return binding;
    }

    function sync() {
      const open = new Map(store.getState().tabs.map((tab) => [tab.documentId, tab]));
      for (const [id, binding] of tracked) {
        if (open.has(id)) continue;
        binding.stop();
        tracked.delete(id);
      }
      for (const [id, tab] of open) {
        const binding = tracked.get(id);
        if (binding) binding.move(tab.path);
        else tracked.set(id, track(tab));
      }
    }

    const unsubscribe = store.subscribe(sync);
    sync();
    return () => {
      unsubscribe();
      for (const binding of tracked.values()) binding.stop();
      tracked.clear();
    };
  }

  async function settled() {
    for (const flush of [...waiting]) flush();
    await Promise.all(pending.values());
    for (const [path, changes] of unsaved) save(path, Object.values(changes));
    await Promise.all(pending.values());
  }

  return { start, settled };
}
