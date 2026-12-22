import { expect, type Page, test } from "@playwright/test";
import type { MemoryPlatform } from "../src/platform/memory.ts";
import {
  chooseConnection,
  externalWrite,
  launch,
  readFile,
  runMenuItem,
  settingsPath,
} from "./memory-platform.ts";
import { showSendDetails } from "./writing-fixtures.ts";

async function configureTaskCopy(page: Page, executable: string, beforeConsent?: () => void) {
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "External Agents" }).click();
  await settings.getByRole("button", { name: "Discover Codex" }).click();
  await settings.getByRole("button", { name: executable, exact: true }).click();
  await settings.getByLabel("Agent permissions").selectOption("taskCopy");
  await settings.getByRole("button", { name: "Try example" }).click();
  beforeConsent?.();
  await settings.getByRole("button", { name: "Allow and send" }).click();
  await expect(settings.getByText("Task copy editing verified", { exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Close" }).click();
}

async function sendDocumentEdit(
  page: Page,
  action: "Preview first" | "Apply directly",
  submit: "enter" | "click" = "enter",
) {
  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.getByRole("combobox").fill("Ask AI");
  await page.keyboard.press("Enter");
  const composer = page.getByRole("region", { name: "Ask AI" });
  await chooseConnection(composer.getByLabel("Recipient"), "Codex");
  await composer.getByLabel("Scope").selectOption("document");
  await composer.getByLabel("Action").selectOption({ label: action });
  const input = composer.getByRole("textbox", { name: "Instruction" });
  await input.fill("Shorten the original sentence.");
  if (submit === "click") {
    await composer.getByRole("button", { name: new RegExp(`^${action} ·`) }).click();
  } else {
    await input.press("Enter");
  }
  return composer;
}

test("an Agent can preview and directly edit a task copy of the unsaved manuscript", async ({
  page,
}) => {
  const executable = "/fixtures/codex";
  const path = "/notes/draft.md";
  const source = "Opening stays.  \r\n\r\nOriginal sentence.\r\n";
  const unsaved = source.replace("Original sentence.", "Original sentence. Handwritten note.");
  const proposed = unsaved.replace("Original sentence.", "Short sentence.");
  const alternative = unsaved.replace("Opening stays.", "Revised opening.");
  const address = "http://127.0.0.1:32490/v1";
  const modelLabel = `Comparison fixture · ${address}/chat/completions`;
  const received: unknown[] = [];
  await page.route("**/__test/task-copy", async (route) => {
    received.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        text: "Revised the copy.",
        taskCopy: received.length === 1 ? "We are reviewing the draft." : proposed,
      },
    });
  });
  await page.route(`${address}/chat/completions`, (route) =>
    route.fulfill({
      json: {
        choices: [
          {
            message: { content: `<replacement>${alternative}</replacement>` },
            finish_reason: "stop",
          },
        ],
      },
    }),
  );
  await launch(page, {
    locale: "en-US",
    files: { [path]: source, [settingsPath]: '{"autosave":false}' },
    openedPaths: [{ path, kind: "file" }],
    externalAgent: { executables: [executable], endpoint: "/__test/task-copy" },
  });

  await configureTaskCopy(page, executable, () => expect(received).toHaveLength(0));

  const editor = page.locator(".cm-content");
  await editor.getByText("Original sentence.", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" Handwritten note.");

  const preview = await sendDocumentEdit(page, "Preview first");
  await expect(preview.getByRole("button", { name: "Apply proposed edit" })).toBeVisible();
  await expect(editor).toContainText("Original sentence. Handwritten note.");
  expect(await readFile(page, path)).toBe(source);

  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Model connections" }).click();
  await settings.getByLabel("Connection name").fill("Comparison fixture");
  await settings.getByLabel("API address").fill(address);
  await settings.getByLabel("Model name").fill("task-copy-comparison");
  await settings.getByRole("button", { name: "Use for this launch" }).click();
  await expect(settings.getByRole("region", { name: "Comparison fixture" })).toBeVisible();
  await settings.getByRole("button", { name: "Close" }).click();
  await preview.getByRole("button", { name: "Try another connection" }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  await chooseConnection(sidebar.getByLabel("Retry connection"), "Comparison fixture");
  await sidebar.getByRole("button", { name: `Send the same request to ${modelLabel}` }).click();
  const comparison = page.getByRole("dialog", { name: "Compare writing alternatives" });
  for (const name of ["Original proposal", "Alternative proposal"]) {
    await comparison
      .getByRole("region", { name })
      .getByRole("button", { name: "Apply proposed edit" })
      .click();
  }
  await comparison.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editor).toContainText("Revised opening.");
  await expect(editor).toContainText("Short sentence. Handwritten note.");
  expect(await readFile(page, path)).toBe(source);
  await sidebar.getByRole("button", { name: "Close", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+Z");
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(editor).toContainText("Opening stays.");
  await expect(editor).toContainText("Original sentence. Handwritten note.");

  const direct = await sendDocumentEdit(page, "Apply directly", "click");
  await expect(direct.getByRole("status")).toHaveText("Applied to the selected text.");
  await expect(editor).toContainText("Short sentence. Handwritten note.");
  await expect(editor).toBeFocused();
  const saveStatus = page.getByRole("button", { name: "Version History" });
  await expect(saveStatus).toHaveText("Unsaved changes");
  expect(await readFile(page, path)).toBe(source);
  await page.keyboard.press("ControlOrMeta+S");
  await expect(saveStatus).toHaveText("Saved");
  await expect.poll(() => readFile(page, path)).toBe(proposed);
  expect(received.slice(1)).toEqual(
    [1, 2].map(() => ({
      path: executable,
      access: "taskCopy",
      request: {
        instruction: expect.stringContaining("Shorten the original sentence."),
        taskCopy: "edit",
        taskContext: { currentDraft: { name: "draft.md", text: unsaved } },
      },
    })),
  );
});

test("a task-copy proposal follows typing after its range is mapped to the live manuscript", async ({
  page,
}) => {
  const executable = "/fixtures/codex";
  const path = "/notes/draft.md";
  const original = "Original sentence.";
  const author = "The author rewrote this.";
  const replacement = "Short sentence.";
  const source = `Opening stays.  \r\n\r\n${original}\r\n`;
  const prefaced = source.replace("Opening stays.", "New preface. Opening stays.");
  let editing = false;
  let releaseReply!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseReply = resolve;
  });
  await page.route("**/__test/task-copy", async (route) => {
    if (route.request().postDataJSON().request.selectedText) {
      await route.fulfill({ json: { text: "Edited the example.", taskCopy: "Short example." } });
      return;
    }
    editing = true;
    await pending;
    await route.fulfill({
      json: { text: "Edited the copy.", taskCopy: source.replace(original, replacement) },
    });
  });
  await launch(page, {
    locale: "en-US",
    files: { [path]: source, [settingsPath]: '{"autosave":false}' },
    openedPaths: [{ path, kind: "file" }],
    externalAgent: { executables: [executable], endpoint: "/__test/task-copy" },
  });
  await configureTaskCopy(page, executable);

  const preview = await sendDocumentEdit(page, "Preview first");
  await expect.poll(() => editing).toBe(true);
  const editor = page.locator(".cm-content");
  await editor.getByText("Opening stays.", { exact: true }).click();
  await editor.press("Home");
  await page.keyboard.insertText("New preface. ");
  releaseReply();
  await expect(preview.getByRole("button", { name: "Apply proposed edit" })).toBeVisible();

  await editor.getByText(original, { exact: true }).click();
  await editor.press("Home");
  await editor.press("Shift+End");
  await page.keyboard.type(author);
  const review = preview.getByRole("group", { name: "Proposed edit 1 of 1" });
  await expect(review.getByText(author, { exact: true })).toBeVisible();
  expect(await readFile(page, path)).toBe(source);
  await review.getByRole("button", { name: "Apply to compared text" }).click();
  await editor.press("ControlOrMeta+S");
  await expect.poll(() => readFile(page, path)).toBe(prefaced.replace(original, replacement));
  await editor.press("ControlOrMeta+Z");
  await editor.press("ControlOrMeta+S");
  await expect.poll(() => readFile(page, path)).toBe(prefaced.replace(original, author));
});

test("a task-copy draft preserves its Markdown and keeps approved source provenance local", async ({
  page,
}) => {
  const executable = "/fixtures/codex";
  const source = "/notes/ridge.md";
  const draftPath = "/notes/bulletin.md";
  const claim = "The north ridge reopened Tuesday.";
  const revised = "The north ridge stayed closed.";
  const draft = `${claim}\n\nThe literal marker is \`<source-passages>\`.\n`;
  const requests: unknown[] = [];
  await page.route("**/__test/task-copy", async (route) => {
    requests.push(route.request().postDataJSON());
    const replies = [
      { text: "Edited the example.", taskCopy: "We are reviewing the draft." },
      {
        text: JSON.stringify({
          requestMaterial: { name: "Ridge log", purpose: "Check access.", query: "north ridge" },
        }),
      },
      {
        taskCopy: draft,
        text: `<source-passages>\n${JSON.stringify([{ claim, material: 1, quote: claim }])}\n</source-passages>`,
      },
    ];
    await route.fulfill({ json: replies[requests.length - 1] });
  });
  await launch(page, {
    locale: "en-US",
    files: { [source]: `Private notes.\n${claim}\n` },
    openedPaths: [{ path: "/notes", kind: "directory" }],
    saveDialogResults: [draftPath],
    externalAgent: { executables: [executable], endpoint: "/__test/task-copy" },
  });
  await configureTaskCopy(page, executable);
  await runMenuItem(page, "file.draftWithAi");
  const composer = page.getByRole("form", { name: "Draft with AI" });
  await composer.getByLabel("Writing connection").selectOption(`agent:${executable}`);
  await composer.getByLabel("Drafting instruction").fill("Draft one statement about the ridge.");
  await showSendDetails(composer);
  await composer.getByLabel("Allow searching the current working folder").check();
  await composer.getByRole("button", { name: "Generate draft" }).click();
  const approval = composer.getByRole("group", { name: "Additional material requested" });
  const label = "ridge.md · line 2";
  await approval.getByRole("radio", { name: label }).check();
  await approval.getByRole("button", { name: "Allow once" }).click();
  const review = page.getByRole("region", { name: "Source passages" });
  await review.getByRole("button", { name: claim, exact: true }).click();
  await runMenuItem(page, "file.save");
  await expect.poll(() => readFile(page, draftPath)).toBe(draft);
  expect(requests[2]).toMatchObject({
    access: "taskCopy",
    request: {
      taskCopy: "draft",
      instruction: expect.stringContaining("write the Markdown to the task copy"),
      taskContext: {
        materialDecisions: [
          { name: "Ridge log", outcome: "allowed", material: { name: label, text: claim } },
        ],
      },
    },
  });
  expect(JSON.stringify(requests)).not.toMatch(/\/notes|Private notes/);
  await externalWrite(page, source, `Private notes.\n${revised}\n`);
  await review.getByRole("button", { name: "Read current source" }).click();
  await expect(review.getByRole("region", { name: "Source comparison" })).toContainText(revised);
  expect(requests).toHaveLength(3);
});

test("an interrupted Agent copy remains a proposal even in direct mode", async ({ page }) => {
  const executable = "/fixtures/codex";
  const path = "/notes/interrupted.md";
  const original = "Original sentence.";
  const revised = "Short sentence.";
  let calls = 0;
  await page.route("**/__test/task-copy", (route) => {
    calls++;
    return route.fulfill({
      json:
        calls === 1
          ? { text: "", taskCopy: "We are reviewing the draft." }
          : { text: "More work was interrupted.", taskCopy: revised, finishReason: "interrupted" },
    });
  });
  await launch(page, {
    locale: "en-US",
    files: { [path]: original, [settingsPath]: '{"autosave":false}' },
    openedPaths: [{ path, kind: "file" }],
    externalAgent: { executables: [executable], endpoint: "/__test/task-copy" },
  });
  await configureTaskCopy(page, executable);
  const composer = await sendDocumentEdit(page, "Apply directly");
  await expect(composer.getByText("More work was interrupted.", { exact: true })).toBeVisible();
  await expect(page.locator(".cm-content")).toHaveText(original);
  expect(await readFile(page, path)).toBe(original);
  await composer.getByRole("button", { name: "Apply proposed edit" }).click();
  await expect(page.locator(".cm-content")).toHaveText(revised);
  await runMenuItem(page, "file.save");
  await expect.poll(() => readFile(page, path)).toBe(revised);
});

test("a temporary session behind a file review asks before its tab closes, then clears its copy", async ({
  page,
}) => {
  const executable = "/fixtures/codex";
  const path = "/notes/temporary.md";
  const other = "/notes/other.md";
  const original = "Original sentence.";
  const saved = {
    version: 1,
    id: "a437fb3f-12cc-4491-9fe0-f4802ab78622",
    path: other,
    title: "Review the other draft",
    updatedAt: 1,
    baseline: original,
    origin: { from: 0, to: original.length, text: original, located: true },
    reading: { anchor: 0, head: 0, top: 0 },
    reviewScroll: 0,
    showSource: false,
    turns: [
      {
        ...{ instruction: "Shorten it", reply: "", recipient: "Codex", recipientId: "agent:x" },
        direct: false,
        suggestions: [
          {
            ...{ id: 0, before: original, after: "Short.", status: "preview" },
            range: { from: 0, to: original.length, located: true },
          },
        ],
      },
    ],
  };
  await page.route("**/__test/task-copy", (route) => {
    const { taskContext } = route.request().postDataJSON().request;
    const taskCopy = taskContext?.currentDraft ? "Short sentence." : "We are reviewing the draft.";
    return route.fulfill({ json: { text: "", taskCopy } });
  });
  await launch(page, {
    locale: "en-US",
    files: { [path]: original, [other]: original, [settingsPath]: '{"autosave":false}' },
    openedPaths: [
      { path: "/notes", kind: "directory" },
      { path, kind: "file" },
    ],
    appData: { [`ai/tasks/${saved.id}/review.json`]: JSON.stringify(saved) },
    externalAgent: { executables: [executable], endpoint: "/__test/task-copy" },
  });
  await configureTaskCopy(page, executable);
  // The copies an agent works on, by task.
  await page.evaluate(() => {
    const { writingTasks } = (window as unknown as { __MINT_MEMORY_PLATFORM__: MemoryPlatform })
      .__MINT_MEMORY_PLATFORM__;
    const { createTemporary, removeTemporary } = writingTasks;
    const copies = new Set<string>();
    Object.assign(window, { copies });
    Object.assign(writingTasks, {
      createTemporary: (id: string) => createTemporary(id).then(() => copies.add(id)),
      removeTemporary: (id: string) => removeTemporary(id).then(() => copies.delete(id)),
    });
  });
  const copies = () =>
    page.evaluate(() => (window as unknown as { copies: Set<string> }).copies.size);

  await runMenuItem(page, "edit.askAI");
  const composer = page.getByRole("region", { name: "Ask AI" });
  await composer.getByLabel("Temporary session").check();
  await chooseConnection(composer.getByLabel("Recipient"), "Codex");
  await expect(composer.getByText(/^Sends .* to Codex \(edits a copy\)$/)).toBeVisible();
  await composer.getByLabel("Action").selectOption({ label: "Preview first" });
  await composer.getByRole("textbox", { name: "Instruction" }).fill("Shorten it.");
  await composer.getByRole("textbox", { name: "Instruction" }).press("Enter");
  await expect(composer.getByRole("button", { name: "Apply proposed edit" })).toBeVisible();
  expect(await copies()).toBe(1);

  await composer.getByRole("button", { name: "Review proposed edits" }).click();
  const review = page.getByRole("dialog", { name: "Review proposed edits" });
  await review.getByRole("combobox", { name: "File" }).selectOption({ label: "other.md" });
  await review.getByRole("button", { name: "Open file review" }).click();
  await expect(page.getByRole("tab", { name: "other.md", selected: true })).toBeVisible();
  await review.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("tab", { name: "temporary.md" }).click();
  await expect(page.getByRole("button", { name: "Resume conversation" })).toBeVisible();

  const confirm = page.getByRole("dialog", { name: "Close temporary session" });
  await runMenuItem(page, "tab.close");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Apply proposed edit" })).toBeVisible();
  expect(await copies()).toBe(1);
  await runMenuItem(page, "tab.close");
  await confirm.getByRole("button", { name: "Close temporary session" }).click();
  await expect(page.getByRole("tab", { name: "temporary.md" })).toHaveCount(0);
  expect(await copies()).toBe(0);
});
