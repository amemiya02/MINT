import type { MintEditor } from "@mint/editor";
import { expect, it } from "vitest";
import { createMemoryPlatform } from "../src/platform/memory.ts";
import { createTabStore } from "../src/tabs/tab-store.ts";

const image = "A".repeat(20_000);
const path = "/notes/a.md";

/** Open the document at a hit in its long line, and answer what gets selected. */
async function select(text: string, line: number) {
  const platform = createMemoryPlatform({ files: { [path]: text } });
  const store = createTabStore({
    platform,
    askUnsaved: async () => "discard",
    askSavePath: async () => null,
  });
  // The backend sends the part of the line around the match.
  await store.openDocument(path, { line, text: "AAA needle AAA", offset: 19_997, from: 4, to: 10 });
  const id = store.getState().tabs[0]?.id ?? -1;
  let selected: string | undefined;
  const editor: Partial<MintEditor> = {
    getText: () => text,
    setSelection: ({ anchor, head }) => {
      selected = text.slice(anchor, head);
    },
    focus() {},
  };
  store.attachEditor(id, editor as MintEditor);
  return { selected, error: store.getState().errors[0]?.kind };
}

it("a hit in a very long line selects the match", async () => {
  const long = `${image} needle ${image}\n`;
  expect(await select(`first\n${long}`, 2)).toEqual({ selected: "needle" });
  expect(await select(`moved\ndown\n${long}`, 2)).toEqual({ selected: "needle" });
  expect((await select(`first\n${image}\n`, 2)).error).toBe("staleSearchResult");
});
