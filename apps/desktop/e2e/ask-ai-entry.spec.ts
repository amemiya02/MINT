import { expect, test } from "@playwright/test";
import { launch, menu, runMenuItem, settingsPath } from "./memory-platform.ts";
import { connectModel } from "./writing-fixtures.ts";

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

  // Choosing other text makes the request about that text and keeps the words typed so far.
  await editor.getByText("First line.", { exact: true }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("ControlOrMeta+J");
  await expect(composer.getByLabel("Scope")).toHaveValue("selection");
  await expect(composer.getByLabel("Instruction", { exact: true })).toHaveValue(
    "Tighten the ending.",
  );
  await expect(composer.getByLabel("Instruction", { exact: true })).toBeFocused();
});

test("without a connection, asking and drafting lead to setting one up", async ({ page }) => {
  await launch(page, { locale: "en-US" });
  await runMenuItem(page, "file.draftWithAi");
  const draft = page.getByRole("form", { name: "Draft with AI" });
  await expect(draft.getByLabel("API address")).toHaveCount(0);
  await draft.getByRole("button", { name: "Set up a connection" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Model connections" })).toBeVisible();
  await connectModel(page, "Fixture", "https://fixture.example.test/v1");
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await expect(draft.getByLabel("Drafting instruction")).toBeFocused();
  await draft.getByRole("button", { name: "Close", exact: true }).click();

  await page.keyboard.press("ControlOrMeta+J");
  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  await expect(composer.getByLabel("Instruction", { exact: true })).toBeFocused();
  await expect(composer.getByRole("group", { name: "Task context to send" })).toBeHidden();
  await composer.getByText("Fixture · fixture.example.test", { exact: false }).last().click();
  await expect(composer.getByRole("group", { name: "Task context to send" })).toBeVisible();
});

test("an instruction can run over several lines, and Enter sends it", async ({ page }) => {
  const endpoint = "https://fixture.example.test/v1/chat/completions";
  let sent = "";
  await page.route(endpoint, (route) => {
    sent = route.request().postDataJSON().messages.at(-1).content;
    return route.fulfill({
      json: { choices: [{ message: { content: "# Notice" }, finish_reason: "stop" }] },
    });
  });
  await launch(page, { locale: "en-US" });
  await runMenuItem(page, "app.settings");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Model connections" }).click();
  await connectModel(page, "Fixture", "https://fixture.example.test/v1");
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await runMenuItem(page, "file.draftWithAi");
  const instruction = page.getByLabel("Drafting instruction");
  await expect(instruction).toBeFocused();
  await page.keyboard.press("Enter");
  const oneLine = (await instruction.boundingBox())?.height ?? 0;
  await page.keyboard.type("A notice for walkers");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Say when the trail opens");
  await expect(instruction).toHaveValue("A notice for walkers\nSay when the trail opens");
  // Enter that only confirms what an input method composed.
  await instruction.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
  expect(sent).toBe("");
  expect((await instruction.boundingBox())?.height).toBeGreaterThan(oneLine);
  expect(sent).toBe("");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-content")).toContainText("Notice");
  expect(sent).toContain("A notice for walkers\nSay when the trail opens");
});

test("an instruction is seen whole in a web view that cannot size a field to its text", async ({
  page,
}) => {
  await page.addInitScript(() => {
    CSS.supports = () => false;
  });
  await launch(page, { locale: "en-US" });
  await page.addStyleTag({ content: ".mint-composer-input { field-sizing: fixed !important }" });
  await connectModel(page, "Fixture", "https://fixture.example.test/v1");
  await runMenuItem(page, "file.draftWithAi");
  const instruction = page.getByLabel("Drafting instruction");
  const hidden = () =>
    instruction.evaluate((field: HTMLTextAreaElement) => field.scrollHeight - field.clientHeight);
  await instruction.fill("请写一则通知，告诉徒步者山脊步道何时重新开放。".repeat(5));
  expect(await hidden()).toBe(0);
  const long = (await instruction.boundingBox())?.height ?? 0;
  await instruction.fill("通知");
  expect((await instruction.boundingBox())?.height).toBeLessThan(long);
});
