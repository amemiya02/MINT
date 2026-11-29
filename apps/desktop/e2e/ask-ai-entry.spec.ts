import { expect, test } from "@playwright/test";
import { launch, menu, settingsPath } from "./memory-platform.ts";

const mac = process.platform === "darwin";

test("Ask AI is always in the status bar and on ⌘J, and asking again returns to the open composer", async ({
  page,
}) => {
  const path = "/notes/draft.md";
  await launch(page, {
    locale: "en-US",
    files: { [path]: "First line.\n\nSecond line.", [settingsPath]: '{"autosave":false}' },
    openedPaths: [{ path, kind: "file" }],
  });
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Model connections" }).click();
  await settings.getByLabel("Connection name").fill("Fixture");
  await settings.getByLabel("API address").fill("https://fixture.example.test/v1");
  await settings.getByLabel("Model name").fill("fixture");
  await settings.getByRole("button", { name: "Use for this launch" }).click();
  await settings.getByRole("button", { name: "Close", exact: true }).click();

  const items = (await menu(page)).flatMap((m) => m.items);
  expect(items.find((i) => i.id === "edit.askAI")?.accelerator).toBe("CmdOrCtrl+J");

  const editor = page.locator(".cm-content");
  await editor.getByText("Second line.", { exact: true }).click();
  // Nothing is selected, so the floating button is hidden; the status bar entry is not.
  await expect(page.getByRole("button", { name: "Ask AI", exact: true })).toHaveCount(0);
  const entry = page.getByRole("contentinfo").getByRole("button", { name: "AI", exact: true });
  await expect(entry).toHaveAttribute("title", mac ? "Ask AI (⌘J)" : "Ask AI (Ctrl+J)");
  await entry.click();

  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  await expect(composer.getByLabel("Scope")).toHaveValue("document");
  const instruction = composer.getByLabel("Instruction", { exact: true });
  await expect(instruction).toBeFocused();
  await instruction.fill("Tighten the ending.");

  // Back in the text with nothing new selected, ⌘J returns to the composer as it was left.
  await editor.getByText("First line.", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+J");
  await expect(instruction).toBeFocused();
  await expect(instruction).toHaveValue("Tighten the ending.");

  // Choosing other text starts a request about that text.
  await editor.getByText("First line.", { exact: true }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("ControlOrMeta+J");
  await expect(composer.getByLabel("Scope")).toHaveValue("selection");
  await expect(composer.getByLabel("Instruction", { exact: true })).toHaveValue("");
  await expect(composer.getByLabel("Instruction", { exact: true })).toBeFocused();
});
