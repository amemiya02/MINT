import { expect, it } from "vitest";
import { buildMenu, commands, retiredCommands } from "../src/commands.ts";
import type { MenuItemSpec } from "../src/platform/platform.ts";
import { checkShortcuts } from "../src/settings/kinds.ts";
import type { ShortcutOverrides } from "../src/settings/schema.ts";

type Item = Extract<MenuItemSpec, { kind: "command" }>;
const isCommand = (item: MenuItemSpec): item is Item => item.kind === "command";

/** The commands that `shortcut` runs, given the user's own shortcuts. */
const runBy = (shortcut: string, overrides: ShortcutOverrides) =>
  buildMenu(
    (key) => key,
    () => {},
    overrides,
  )
    .flatMap(({ items }) => items.filter(isCommand))
    .filter(({ accelerator }) => accelerator === shortcut)
    .map(({ id }) => id);

it("a shortcut the user chose runs their command, not the one that has it by default", () => {
  expect(runBy("CmdOrCtrl+B", {})).toEqual(["format.bold"]);
  expect(runBy("CmdOrCtrl+B", { "view.outline": "CmdOrCtrl+B" })).toEqual(["view.outline"]);
  // A command that no longer exists takes nothing away.
  expect(runBy("CmdOrCtrl+B", { "view.toolbarTop": "CmdOrCtrl+B" })).toEqual(["format.bold"]);
});

it("no two commands have the same shortcut by default", () => {
  const defaults = commands.flatMap((c) => ("accelerator" in c ? [c.accelerator] : []));
  for (const shortcut of defaults) expect(runBy(shortcut, {})).toHaveLength(1);
});

it("shortcuts of commands that are gone move on or go quietly", () => {
  expect(
    checkShortcuts({ "file.exportHtml": "F6", "view.toolbarTop": "F7", "file.unheard": "F8" }, {}),
  ).toEqual({
    shortcuts: { "file.export": "F6", "file.unheard": "F8" },
    invalid: [],
    unknown: ["file.unheard"],
  });
  expect(checkShortcuts({ "file.exportPdf": "F6", "file.export": "F5" }, {}).shortcuts).toEqual({
    "file.export": "F5",
  });
  expect(checkShortcuts({ "file.exportPdf": null }, {}).shortcuts).toEqual({});
  const ids: readonly string[] = commands.map(({ id }) => id);
  for (const id of Object.keys(retiredCommands)) expect(ids).not.toContain(id);
});
