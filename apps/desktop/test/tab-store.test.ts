import type { MintEditor } from "@mint/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave } from "../src/autosave/autosave.ts";
import { createMemoryPlatform } from "../src/platform/memory.ts";
import { createTabStore, type Tab, type UnsavedChoice } from "../src/tabs/tab-store.ts";

// What a tab says about its document must be true: "saved" means the file holds the text, and
// text the user has not settled is never dropped or written behind their back.

const a = "/notes/a.md";
const b = "/notes/b.md";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Let everything that waits on the platform finish. */
const settle = () => vi.advanceTimersByTimeAsync(0);

async function open(paths: readonly string[] = [a]) {
  const platform = createMemoryPlatform({ files: { [a]: "base", [b]: "base" } });
  const answers: ((choice: UnsavedChoice) => void)[] = [];
  const store = createTabStore({
    platform,
    askUnsaved: () => new Promise((answer) => answers.push(answer)),
    askSavePath: async () => null,
  });
  const autosave = createAutosave({ store, isEnabled: () => true });
  const texts = new Map<number, string>();
  const tabOf = (path: string) => store.getState().tabs.find((t) => t.path === path) as Tab;
  for (const path of paths) {
    await store.openDocument(path);
    const { id } = tabOf(path);
    texts.set(id, "base");
    store.attachEditor(id, {
      getText: () => texts.get(id),
      replaceText(text: string) {
        texts.set(id, text);
        store.markChanged(id);
      },
      focus() {},
    } as Partial<MintEditor> as MintEditor);
  }
  function change(path: string, text: string, fromHistory: boolean) {
    const { id } = tabOf(path);
    texts.set(id, text);
    store.markChanged(id, fromHistory);
    autosave.edited(id);
  }
  return {
    platform,
    store,
    answers,
    tab: tabOf,
    text: (path: string) => texts.get(tabOf(path).id),
    type: (path: string, text: string) => change(path, text, false),
    undo: (path: string, text: string) => change(path, text, true),
    /** Hold back the next write until the returned function is called. */
    holdSave() {
      const save = platform.saveDocument.bind(platform);
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      platform.saveDocument = async (...args) => {
        platform.saveDocument = save;
        await held;
        return save(...args);
      };
      return release;
    },
  };
}

describe("a document that also changed on disk", () => {
  it("stays unsaved when the user undoes their edit and keeps their text", async () => {
    const { platform, store, tab, type, undo } = await open();
    type(a, "mine");
    platform.externalWrite(a, "theirs");
    await settle();
    undo(a, "base");
    expect(tab(a)).toMatchObject({ dirty: true, external: { kind: "conflict" } });

    store.resolveConflict(tab(a).id, "keepMine");
    expect(tab(a)).toMatchObject({ dirty: true, external: null });
    expect(await store.save(tab(a).id)).toBe(true);
    expect(platform.files.get(a)).toBe("base");
    expect(tab(a).dirty).toBe(false);
  });

  it("is no longer in conflict once the file is as it was", async () => {
    const { platform, tab, text, type } = await open();
    type(a, "mine");
    platform.externalWrite(a, "theirs");
    await settle();
    expect(tab(a).external?.kind).toBe("conflict");
    platform.externalWrite(a, "base");
    await settle();
    expect(tab(a)).toMatchObject({ dirty: true, external: null });
    expect(text(a)).toBe("mine");
  });

  it("keeps the text it was given when it was deleted, until that is saved again", async () => {
    const { platform, store, tab, type, undo } = await open();
    platform.externalRemove(a);
    await settle();
    expect(tab(a)).toMatchObject({ dirty: true, external: { kind: "missing" } });
    store.dismissExternal(tab(a).id);
    type(a, "base!");
    undo(a, "base");
    expect(tab(a).dirty).toBe(true);
    expect(await store.save(tab(a).id)).toBe(true);
    expect(platform.files.get(a)).toBe("base");
  });

  it("is compared with the disk only after a running save", async () => {
    const { platform, store, tab, text, type, holdSave } = await open();
    type(a, "mine");
    const release = holdSave();
    const saved = store.save(tab(a).id);
    await settle();
    platform.externalWrite(a, "theirs");
    await settle();
    expect(tab(a).external).toBe(null);
    release();
    expect(await saved).toBe(false);
    await settle();
    expect(tab(a).external).toEqual({ kind: "conflict", diskText: "theirs" });
    expect(text(a)).toBe("mine");
  });
});

describe("renaming", () => {
  const to = "/notes/renamed.md";

  it("waits for a save that is under way, and later saves go to the new path", async () => {
    const { platform, store, tab, text, type, holdSave } = await open();
    type(a, "mine");
    const release = holdSave();
    const saved = store.save(tab(a).id);
    const renamed = store.changeFiles([a], async () => {
      await platform.rename(a, to);
      store.pathRenamed(a, to);
    });
    await settle();
    type(a, "mine, longer");
    const again = store.save(tab(a).id);
    release();
    await Promise.all([saved, renamed, again]);
    await settle();
    expect(Object.fromEntries(platform.files)).toEqual({ [to]: "mine, longer", [b]: "base" });
    expect(text(to)).toBe("mine, longer");
    expect(tab(to)).toMatchObject({ dirty: false, external: null });
  });

  it("makes a save wait, which then writes what the editor holds by then", async () => {
    const { platform, store, tab, text, type } = await open();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const renamed = store.changeFiles([a], async () => {
      await held;
      await platform.rename(a, to);
      store.pathRenamed(a, to);
    });
    await settle();
    type(a, "mine");
    const saved = store.save(tab(a).id);
    await settle();
    type(a, "mine, longer");
    release();
    await Promise.all([renamed, saved]);
    await settle();
    expect(Object.fromEntries(platform.files)).toEqual({ [to]: "mine, longer", [b]: "base" });
    expect(text(to)).toBe("mine, longer");
  });

  it("goes on noticing changes at the new path", async () => {
    const { platform, store, text } = await open();
    await store.changeFiles([a], async () => {
      await platform.rename(a, to);
      store.pathRenamed(a, to);
    });
    await settle();
    platform.externalWrite(to, "theirs");
    await settle();
    expect(text(to)).toBe("theirs");
  });
});

describe("closing", () => {
  it("does not save a document in the background while the user is asked about it", async () => {
    const { platform, store, tab, type, answers } = await open();
    type(a, "refused");
    const closed = store.close(tab(a).id);
    await vi.advanceTimersByTimeAsync(5000);
    answers[0]?.("discard");
    expect(await closed).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(platform.files.get(a)).toBe("base");
  });

  it("keeps to an earlier Don't Save while it asks about the other documents", async () => {
    const { platform, store, type, answers } = await open([a, b]);
    type(a, "refused");
    type(b, "refused, too");
    const closed = store.closeAll();
    await settle();
    answers[0]?.("discard");
    await vi.advanceTimersByTimeAsync(5000);
    answers[1]?.("discard");
    expect(await closed).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect([platform.files.get(a), platform.files.get(b)]).toEqual(["base", "base"]);
  });

  it("goes back to saving in the background when the user cancels", async () => {
    const { platform, store, tab, type, answers } = await open();
    type(a, "mine");
    const closed = store.close(tab(a).id);
    await vi.advanceTimersByTimeAsync(5000);
    answers[0]?.("cancel");
    expect(await closed).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(platform.files.get(a)).toBe("mine");
  });

  it("stays open for an edit made while it saved", async () => {
    const { store, tab, type, answers, holdSave } = await open();
    type(a, "mine");
    const release = holdSave();
    const closed = store.close(tab(a).id);
    await settle();
    answers[0]?.("save");
    await settle();
    type(a, "mine, longer");
    release();
    expect(await closed).toBe(false);
    expect(tab(a).dirty).toBe(true);
  });

  it("closes no window with edits made after the answers", async () => {
    const { store, type, answers } = await open([a, b]);
    type(a, "refused");
    type(b, "refused, too");
    const closed = store.closeAll();
    await settle();
    answers[0]?.("discard");
    await settle();
    type(a, "written since");
    answers[1]?.("discard");
    expect(await closed).toBe(false);
    expect(store.getState().tabs).toHaveLength(2);
  });
});
