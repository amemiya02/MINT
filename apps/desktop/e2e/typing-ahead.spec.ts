// Nobody waits for a window to appear before typing into it. What is typed right after a
// command belongs to what the command opens, never to the document behind it.
import { expect, type Page, test } from "@playwright/test";
import type { MemoryPlatform } from "../src/platform/memory.ts";
import { launch, openFromOutside } from "./memory-platform.ts";
import { connectModel, streamingModel } from "./writing-fixtures.ts";

type MintWindow = { __MINT_MEMORY_PLATFORM__: MemoryPlatform };

// Everything a command opens that takes the keyboard.
const commands = [
  "view.commandPalette",
  "file.quickOpen",
  "file.draftWithAi",
  "file.export",
  "file.history",
  "edit.find",
  "edit.searchFolder",
  "edit.addAnnotation",
  "edit.askAI",
  "edit.askFolderAI",
  "edit.writingTasks",
  "app.settings",
];

function documentHasKeyboardAfter(page: Page, command: string): Promise<boolean> {
  return page.evaluate((id) => {
    (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.runMenuItem(id);
    return document.activeElement?.closest(".cm-content") != null;
  }, command);
}

for (const command of commands) {
  test(`typing right after ${command} leaves the document alone`, async ({ page }) => {
    const text = "Keep every word";
    await launch(page, { files: { "/notes/a.md": text }, locale: "en-US" });
    await openFromOutside(page, [{ path: "/notes", kind: "directory" }]);
    await openFromOutside(page, [{ path: "/notes/a.md", kind: "file" }]);
    const editor = page.locator(".cm-content").first();
    await editor.click();
    // Typing over a selection would lose it.
    await page.keyboard.press("ControlOrMeta+A");

    // Asked before the page gets to do anything else: a key pressed by the test arrives too
    // late to notice a window that takes the keyboard a moment after the command.
    expect(await documentHasKeyboardAfter(page, command)).toBe(false);
    await page.keyboard.type("zebra");
    await expect(editor).not.toBeFocused();
    await expect(editor).toHaveText(text);
  });
}

for (const connected of [true, false]) {
  test(`asking again ${connected ? "with" : "without"} a connection takes the keyboard back from the document`, async ({
    page,
  }) => {
    const model = await streamingModel();
    await launch(page, {
      files: { "/notes/a.md": "Keep every word" },
      openedPaths: [{ path: "/notes/a.md", kind: "file" }],
      locale: "en-US",
    });
    if (connected) await connectModel(page, "Writer", model.address);
    const editor = page.locator(".cm-content");
    // The second round finds the composer open.
    for (const command of ["edit.askAI", "edit.askAI"]) {
      await editor.getByText("Keep every word").click();
      await page.keyboard.press("ControlOrMeta+A");
      expect(await documentHasKeyboardAfter(page, command)).toBe(false);
      await expect(
        page.getByRole(connected ? "textbox" : "button", {
          name: connected ? "Instruction" : "Set up a connection",
        }),
      ).toBeVisible();
      await expect(editor).not.toBeFocused();
    }
    await expect(editor).toHaveText("Keep every word");
    await model.stop();
  });
}

for (const command of ["file.draftWithAi", "edit.askAI"]) {
  test(`typing right after ${command} leaves the page it starts blank`, async ({ page }) => {
    await launch(page, { locale: "en-US" });
    expect(await documentHasKeyboardAfter(page, command)).toBe(false);
    await page.keyboard.type("zebra");
    await expect(page.getByRole("button", { name: "Set up a connection" })).toBeVisible();
    await expect(page.locator(".cm-content")).toHaveText("");
  });
}

for (const command of ["app.settings", "edit.writingTasks"]) {
  test(`closing what ${command} opened gives the keyboard back to the document`, async ({
    page,
  }) => {
    await launch(page, {
      files: { "/notes/a.md": "Keep every word" },
      openedPaths: [{ path: "/notes/a.md", kind: "file" }],
      locale: "en-US",
    });
    const editor = page.locator(".cm-content");
    await editor.click();
    expect(await documentHasKeyboardAfter(page, command)).toBe(false);
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(editor).toBeFocused();
  });
}
