import { expect, type Page, test } from "@playwright/test";
import type { SavedWritingTask } from "../src/ai/writing-tasks.ts";
import type { MemoryPlatform, MemoryPlatformOptions } from "../src/platform/memory.ts";
import {
  launch,
  openAllWritingTasks,
  readFile,
  runMenuItem,
  settingsPath,
  unreportedWrite,
} from "./memory-platform.ts";
import {
  connectModel,
  countWrites,
  renderedDuring,
  savedTasks,
  showMaterialLimits,
  streamingModel,
  watchRenders,
} from "./writing-fixtures.ts";

type MintWindow = { __MINT_MEMORY_PLATFORM__: MemoryPlatform };

const path = "/notes/draft.md";
let model: Awaited<ReturnType<typeof streamingModel>>;

test.beforeEach(async () => {
  model = await streamingModel();
});
test.afterEach(() => model.stop());

function start(page: Page, text: string, options: Partial<MemoryPlatformOptions> = {}) {
  return launch(page, {
    locale: "en-US",
    ...options,
    files: { [path]: text, [settingsPath]: '{"autosave":false}', ...options.files },
    openedPaths: options.openedPaths ?? [{ path, kind: "file" }],
  });
}

function reply(text: string) {
  return `<replacement>${text}</replacement>`;
}

async function askAboutAll(page: Page, instruction: string) {
  await page.locator(".cm-content").first().press("ControlOrMeta+A");
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  const input = composer.getByRole("textbox", { name: "Instruction" });
  await input.fill(instruction);
  await input.press("Enter");
  return composer;
}

function oldTask(overrides: Partial<SavedWritingTask> = {}): SavedWritingTask {
  return {
    version: 1,
    id: "d52260cd-9b04-43d7-a040-e39f529b5501",
    path,
    title: "Tighten the opening.",
    updatedAt: 1,
    baseline: "One line.",
    origin: { from: 0, to: 9, located: true, text: "One line." },
    reading: { anchor: 0, head: 0, top: 0 },
    reviewScroll: 0,
    showSource: false,
    turns: [],
    ...overrides,
  };
}

const recordOf = (task: SavedWritingTask) => ({
  [`ai/tasks/${task.id}/review.json`]: JSON.stringify(task),
});

test("a follow-up works on the text as the previous edit left it", async ({ page }) => {
  await start(page, "The start was very slow.");
  await connectModel(page, "Writer", model.address);
  const composer = await askAboutAll(page, "Tighten this.");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish(reply("The start was slow."));
  await composer.getByRole("button", { name: "Apply proposed edit", exact: true }).click();
  const editor = page.locator(".cm-content");
  await expect(editor).toHaveText("The start was slow.");
  await composer.getByRole("button", { name: "Continue in sidebar" }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  await sidebar.getByLabel("Action").selectOption("preview");
  const input = sidebar.getByRole("textbox", { name: "Instruction" });
  await input.fill("Name the season.");
  await input.press("Enter");
  await expect.poll(() => model.calls.length).toBe(2);
  expect(JSON.parse(model.calls[1]?.sent ?? "{}").selectedText).toBe("The start was slow.");
  model.calls[1]?.finish(reply("The winter start was slow."));
  await sidebar.getByRole("button", { name: "Apply proposed edit", exact: true }).click();
  await expect(editor).toHaveText("The winter start was slow.");
});

test("a passage that is gone is not replaced by the whole document in what is sent", async ({
  page,
}) => {
  await start(page, "Private opening.\n\nShare this line.\n\nPrivate ending.");
  await connectModel(page, "Writer", model.address);
  const editor = page.locator(".cm-content");
  await editor.getByText("Share this line.", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  const input = composer.getByRole("textbox", { name: "Instruction" });
  await input.fill("Is this clear?");
  await editor.press("Backspace");
  await expect(editor).not.toContainText("Share this line.");
  await expect(composer.getByRole("alert")).toContainText("Choose what to send instead");
  await expect(composer.getByRole("button", { name: /· Writer ·/ })).toBeDisabled();
  await input.press("Enter");
  await expect(input).toHaveValue("Is this clear?");
  // Taking the deletion back brings the passage back with it.
  await editor.press("ControlOrMeta+Z");
  await expect(editor).toContainText("Share this line.");
  await expect(composer.getByRole("alert")).toHaveCount(0);
  await expect(composer.getByRole("button", { name: /· Writer ·/ })).toBeEnabled();
  // Undoing a larger deletion must not send all of that instead.
  await editor.press("ControlOrMeta+A");
  await editor.press("Backspace");
  await editor.press("ControlOrMeta+Z");
  await expect(editor).toContainText("Private opening.");
  await expect(composer.getByRole("alert")).toContainText("Choose what to send instead");
  await composer.getByLabel("Scope").selectOption({ label: "Instruction only" });
  await input.press("Enter");
  await expect.poll(() => model.calls.length).toBe(1);
  expect(model.calls[0]?.sent).not.toContain("Private");
  model.calls[0]?.finish("Yes.");
});

test("a message whose task cannot be saved is not sent and stays as written", async ({ page }) => {
  await start(page, "One line.");
  await connectModel(page, "Writer", model.address);
  const setDisk = (full: boolean) =>
    page.evaluate((full) => {
      const { writingTasks } = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
      const kept = window as unknown as { create?: typeof writingTasks.create };
      kept.create ??= writingTasks.create;
      const create = full ? () => Promise.reject(new Error("disk full")) : kept.create;
      Object.assign(writingTasks, { create });
    }, full);
  await setDisk(true);
  const composer = await askAboutAll(page, "Is this clear?");
  await expect(composer.getByRole("alert")).toContainText("could not be saved");
  const input = composer.getByRole("textbox", { name: "Instruction" });
  await expect(input).toHaveValue("Is this clear?");
  expect(model.calls).toHaveLength(0);
  await setDisk(false);
  await input.press("Enter");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish("Yes.");
  await expect(composer.getByText("Yes.")).toBeVisible();
});

test("a direct edit is not made on text that another program has just replaced", async ({
  page,
}) => {
  await start(page, "The start was very slow.");
  await connectModel(page, "Writer", model.address);
  await askAboutAll(page, "Tighten this, apply directly");
  await expect.poll(() => model.calls.length).toBe(1);
  await unreportedWrite(page, path, "Rewritten elsewhere.");
  model.calls[0]?.finish(reply("The start was slow."));
  const editor = page.locator(".cm-content");
  await expect(editor).toHaveText("Rewritten elsewhere.");
  await expect(page.getByRole("status").filter({ hasText: "to review" })).toBeVisible();
  await expect(editor).toHaveText("Rewritten elsewhere.");
  expect(await readFile(page, path)).toBe("Rewritten elsewhere.");
});

test("a message sent below a long conversation stays in view with its outcome", async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 600 });
  await start(page, "One line.");
  await connectModel(page, "Writer", model.address);
  const composer = await askAboutAll(page, "Is this clear?");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish("It is clear.\n".repeat(20));
  await composer.getByRole("button", { name: "Continue in sidebar" }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  const input = sidebar.getByRole("textbox", { name: "Instruction" });
  await input.fill("Is the tone right?");
  await input.press("Enter");
  await expect(sidebar.getByRole("button", { name: "Stop generation" })).toBeInViewport();
  await expect.poll(() => model.calls.length).toBe(2);
  model.calls[1]?.disconnect();
  await expect(sidebar.getByText("Connection interrupted")).toBeInViewport();
});

test("asking again about a text just edited continues that conversation", async ({ page }) => {
  await start(page, "The start was very slow.");
  await connectModel(page, "Writer", model.address);
  await page.locator(".cm-content").press("ControlOrMeta+A");
  await runMenuItem(page, "edit.askAI");
  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  await composer.getByLabel("Action").selectOption("direct");
  await composer.getByRole("textbox", { name: "Instruction" }).fill("Tighten this.");
  await page.keyboard.press("Enter");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish(reply("The start was slow."));
  const editor = page.locator(".cm-content");
  await expect(editor).toHaveText("The start was slow.");

  await editor.press("ControlOrMeta+A");
  await runMenuItem(page, "edit.askAI");
  await page.keyboard.type("Shorter.");
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  await expect(sidebar.getByRole("textbox", { name: "Instruction" })).toHaveValue("Shorter.");
  await expect(editor).toHaveText("The start was slow.");
});

test("typing beside a saved task writes it in pauses, and closing the tab writes the rest", async ({
  page,
}) => {
  await start(page, "One line.");
  await connectModel(page, "Writer", model.address);
  const composer = await askAboutAll(page, "Is this clear?");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish("It is clear.");
  await composer.getByRole("button", { name: "Continue in sidebar" }).click();
  const editor = page.locator(".cm-content");
  await editor.press("ControlOrMeta+End");
  await page.waitForTimeout(1500);
  const writes = await countWrites(page, "ai/tasks/");
  await page.keyboard.type(" Forty more characters typed by the author.");
  expect(await writes()).toBeLessThanOrEqual(3);
  await page.keyboard.press("ControlOrMeta+S");
  await runMenuItem(page, "tab.close");
  await expect(page.getByRole("tab", { name: "draft.md" })).toHaveCount(0);
  await expect
    .poll(async () => (await savedTasks(page))[0]?.baseline)
    .toBe("One line. Forty more characters typed by the author.");
});

test("closing a tab during generation keeps the received text and offers to retry", async ({
  page,
}) => {
  await start(page, "One line.");
  await connectModel(page, "Writer", model.address);
  const composer = await askAboutAll(page, "Explain this line.");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.write("The line says one thing");
  await expect(composer.getByText("The line says one thing")).toBeVisible();
  await runMenuItem(page, "tab.close");
  await expect(page.getByRole("tab", { name: "draft.md" })).toHaveCount(0);

  await openAllWritingTasks(page);
  await page.getByRole("button", { name: "Explain this line.", exact: true }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  await expect(sidebar.getByText("The line says one thing")).toBeVisible();
  await expect(sidebar.getByText("Connection interrupted", { exact: true })).toBeVisible();
  await sidebar.getByRole("button", { name: "Retry generation", exact: true }).click();
  await expect.poll(() => model.calls.length).toBe(2);
  expect(model.calls[1]?.sent).toBe(model.calls[0]?.sent);
  model.calls[1]?.finish("The line says one thing plainly.");
  await expect(sidebar.getByRole("textbox", { name: "AI reply" })).toHaveValue(
    "The line says one thing plainly.",
  );
});

test("a request interrupted in an earlier version stays in the conversation after the next one", async ({
  page,
}) => {
  const task = oldTask({
    pending: {
      id: "earlier",
      instruction: "Check the opening.",
      recipient: "Writer",
      recipientId: "model:gone",
      partial: "The opening could",
    },
  });
  await start(page, "One line.", { appData: recordOf(task) });
  await connectModel(page, "Writer", model.address);
  await runMenuItem(page, "edit.writingTasks");
  await page.getByRole("button", { name: task.title, exact: true }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  await expect(sidebar.getByText("The opening could")).toBeVisible();
  await sidebar.getByLabel(/recipient/i).selectOption({ index: 1 });
  const input = sidebar.getByRole("textbox", { name: "Instruction" });
  await input.fill("Try once more.");
  await input.press("Enter");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish("Now complete.");
  await expect(sidebar.getByRole("textbox", { name: "AI reply" }).last()).toHaveValue(
    "Now complete.",
  );
  await expect(sidebar.getByText("The opening could")).toBeVisible();
  await expect
    .poll(async () => (await savedTasks(page))[0]?.turns.map(({ instruction }) => instruction))
    .toEqual(["Check the opening.", "Try once more."]);
});

test("a retry in batches that is closed halfway keeps every batch for the next one", async ({
  page,
}) => {
  const requests = ["First batch.", "Second batch."].map((instruction) => ({ instruction }));
  const recipientId = "model:gone";
  const turn = { id: "t1", instruction: "Summarise.", recipient: "Old", recipientId, reply: "" };
  const baseline = { scope: "instruction" as const, requests };
  const task = oldTask({
    turns: [{ ...turn, direct: false, status: "interrupted", baseline }],
  });
  await start(page, "One line.", { appData: recordOf(task) });
  await connectModel(page, "Writer", model.address);
  await runMenuItem(page, "edit.writingTasks");
  await page.getByRole("button", { name: task.title, exact: true }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  await sidebar.getByLabel("Retry connection").selectOption({ index: 1 });
  await sidebar.getByRole("button", { name: "Retry with selected connection" }).click();
  await expect.poll(() => model.calls.length).toBe(1);
  await page.keyboard.press("ControlOrMeta+W");
  await expect
    .poll(async () => (await savedTasks(page))[0]?.turns.at(-1)?.baseline?.requests)
    .toEqual(requests);
});

test("a failed draft is kept among the writing tasks, can be retried, and can be dismissed", async ({
  page,
}) => {
  const instruction = "Draft the ridge report.";
  await launch(page, { locale: "en-US" });
  await connectModel(page, "Writer", model.address);
  await page.getByRole("button", { name: "Draft with AI" }).click();
  const draft = page.getByRole("form", { name: "Draft with AI" });
  await draft.getByLabel("Drafting instruction").fill(instruction);
  await draft.getByRole("button", { name: "Generate draft" }).click();
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.write("The ridge");
  await expect(draft.getByText("The ridge", { exact: true })).toBeVisible();
  model.calls[0]?.disconnect();
  await expect(draft.getByText("Connection interrupted", { exact: true })).toBeVisible();
  await expect
    .poll(async () =>
      (await savedTasks(page)).map(({ title, turns }) => [title, turns[0]?.partial]),
    )
    .toEqual([[instruction, "The ridge"]]);

  await draft.getByRole("button", { name: "Retry generation", exact: true }).click();
  await expect.poll(() => model.calls.length).toBe(2);
  model.calls[1]?.disconnect();
  await expect(draft.getByText("Connection interrupted", { exact: true })).toBeVisible();
  await draft.getByRole("button", { name: "Close", exact: true }).click();
  await expect(draft).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Resume conversation" })).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeFocused();

  await page.getByRole("button", { name: "Draft with AI" }).click();
  await draft.getByLabel("Drafting instruction").fill("Draft it again.");
  await draft.getByRole("button", { name: "Generate draft" }).click();
  await expect.poll(() => model.calls.length).toBe(3);
  model.calls[2]?.disconnect();
  await draft.getByRole("button", { name: "Retry generation", exact: true }).click();
  await expect.poll(() => model.calls.length).toBe(4);
  model.calls[3]?.finish("The ridge is open.");
  await expect(page.locator(".cm-content")).toHaveText("The ridge is open.");
  await expect(page.getByText("could not be saved", { exact: false })).toHaveCount(0);
  await expect
    .poll(async () => (await savedTasks(page)).find(({ title }) => title === "Draft it again."))
    .toMatchObject({ turns: [{ reply: "The ridge is open.", status: "complete" }] });
});

test("a draft that arrives after the author started writing can still be used", async ({
  page,
}) => {
  await launch(page, { locale: "en-US" });
  await connectModel(page, "Writer", model.address);
  await page.getByRole("button", { name: "Draft with AI" }).click();
  const draft = page.getByRole("form", { name: "Draft with AI" });
  await draft.getByLabel("Drafting instruction").fill("Draft the ridge report.");
  await draft.getByRole("button", { name: "Generate draft" }).click();
  await expect.poll(() => model.calls.length).toBe(1);
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.insertText("My own words.");
  model.calls[0]?.finish("The ridge is open.");
  const received = draft.getByRole("textbox", { name: "AI reply" });
  await expect(received).toHaveValue("The ridge is open.");
  await received.evaluate((field: HTMLTextAreaElement) => field.select());
  await draft.getByRole("button", { name: /Insert/ }).click();
  await expect(editor).toContainText("The ridge is open.");
  await expect(editor).toContainText("My own words.");
});

test("an agent stays the recipient of a saved task after it is updated", async ({ page }) => {
  const executable = "/opt/agents/codex";
  const suggestion = {
    id: 0,
    before: "One line.",
    after: "One short line.",
    status: "preview" as const,
    range: { from: 0, to: 9, located: true },
  };
  const turn = { instruction: "Shorten.", reply: "x", recipient: "Codex", direct: false };
  const current = oldTask({
    turns: [
      {
        ...turn,
        recipientId: `agent:${JSON.stringify([executable, "older revision", "readOnly"])}`,
        suggestions: [suggestion],
      },
    ],
  });
  const fromDialog = oldTask({
    id: "0f6d5f1e-7a54-4a39-8b7e-0f1f3f1f0002",
    title: "Asked in the dialog.",
    turns: [{ ...turn, recipientId: `agent:${executable}`, suggestions: [suggestion] }],
  });
  await start(page, "One line.", {
    appData: { ...recordOf(current), ...recordOf(fromDialog) },
    externalAgent: { executables: [executable], endpoint: "/__test/external-agent" },
  });
  await page.evaluate(async (executable) => {
    const { externalAgent } = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
    await externalAgent.approve(await externalAgent.inspect(executable), "readOnly");
  }, executable);
  for (const task of [current, fromDialog]) {
    await runMenuItem(page, "edit.writingTasks");
    await page.getByRole("button", { name: task.title, exact: true }).click();
    const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
    await expect(
      sidebar.getByRole("combobox", { name: /recipient/i }).locator("option:checked"),
    ).toContainText("Codex");
    await expect(sidebar.getByRole("button", { name: /rewrite/i })).toBeVisible();
    await sidebar.getByRole("button", { name: "Close", exact: true }).click();
  }
});

test("opening documents never reads the saved writing tasks themselves", async ({ page }) => {
  const others = ["/notes/a.md", "/notes/b.md"];
  await launch(page, {
    locale: "en-US",
    files: { [path]: "One line.", "/notes/a.md": "A", "/notes/b.md": "B" },
    openDialogResults: [path, ...others],
    appData: recordOf(oldTask()),
  });
  await page.evaluate(() => {
    const { writingTasks } = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
    const list = writingTasks.list;
    const counter = window as unknown as { __LISTS__: number };
    counter.__LISTS__ = 0;
    writingTasks.list = (...args) => {
      counter.__LISTS__++;
      return list(...args);
    };
  });
  for (const opened of ["draft.md", "a.md", "b.md"]) {
    await page.keyboard.press("ControlOrMeta+O");
    await expect(page.getByRole("tab", { name: opened, selected: true })).toBeVisible();
  }
  await page.getByRole("tab", { name: "draft.md" }).click();
  await runMenuItem(page, "edit.askAI");
  await expect(page.getByRole("button", { name: "Writing tasks", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __LISTS__: number }).__LISTS__)).toBe(0);
});

test("a streamed reply renders only the panel that shows it", async ({ page }) => {
  await watchRenders(page);
  await start(page, "One line.");
  await connectModel(page, "Writer", model.address);
  const composer = await askAboutAll(page, "Explain this line.");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.write("Word 0");
  await expect(composer.getByText("Word 0")).toBeVisible();
  const rendered = await renderedDuring(page, async () => {
    for (let index = 1; index <= 20; index++) model.calls[0]?.write(` word ${index}`);
    await expect(composer.getByText("word 20")).toBeVisible();
  });
  expect(rendered.length).toBeGreaterThan(0);
  for (const name of ["App", "TabBar", "TabPanel", "StatusBar"])
    expect(rendered).not.toContain(name);
});

test("typing costs the same with a closed writing task as without one", async ({ page }) => {
  await watchRenders(page);
  await start(page, "One line.");
  await connectModel(page, "Writer", model.address);
  const editor = page.locator(".cm-content");
  const type = async () => {
    await editor.press("ControlOrMeta+End");
    await page.keyboard.type("abc");
    await page.waitForTimeout(700);
  };
  await type();
  const before = await renderedDuring(page, type);
  const composer = await askAboutAll(page, "Is this clear?");
  await expect.poll(() => model.calls.length).toBe(1);
  model.calls[0]?.finish("It is clear.");
  await expect(composer.getByRole("textbox", { name: "AI reply" })).toBeVisible();
  await composer.getByRole("button", { name: "Close", exact: true }).click();
  await type();
  expect(await renderedDuring(page, type)).toEqual(before);
});

test("asking about another selection keeps unsent words and material, not what was sent", async ({
  page,
}) => {
  await start(page, "First line.\n\nSecond line.");
  await connectModel(page, "Writer", model.address);
  const editor = page.locator(".cm-content");
  await editor.press("ControlOrMeta+Home");
  await page.keyboard.press("Shift+End");
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  const input = composer.getByRole("textbox", { name: "Instruction" });
  await input.fill("Compare this with my notes.");
  await composer.getByText("Add files or paste text", { exact: true }).click();
  await composer.getByRole("textbox", { name: "Pasted material" }).fill("My notes.");
  await composer.getByRole("button", { name: "Add pasted text", exact: true }).click();
  await editor.press("ControlOrMeta+End");
  await page.keyboard.press("Shift+Home");
  await runMenuItem(page, "edit.askAI");
  await expect(input).toHaveValue("Compare this with my notes.");
  await input.press("Enter");
  await expect.poll(() => model.calls.length).toBe(1);
  expect(JSON.parse(model.calls[0]?.sent ?? "{}")).toEqual({
    instruction: "Compare this with my notes.",
    selectedText: "Second line.",
    taskContext: { materials: [{ name: "Pasted text", text: "My notes." }] },
  });
  model.calls[0]?.finish("They agree.");
  await expect(composer.getByRole("button", { name: "Continue in sidebar" })).toBeVisible();

  await editor.press("ControlOrMeta+Home");
  await page.keyboard.press("Shift+End");
  await runMenuItem(page, "edit.askAI");
  await input.fill("Is this clear?");
  await input.press("Enter");
  await expect.poll(() => model.calls.length).toBe(2);
  expect(JSON.parse(model.calls[1]?.sent ?? "{}")).toEqual({
    instruction: "Is this clear?",
    selectedText: "First line.",
  });
});

test("a draft skill run in batches on a task copy keeps every batch", async ({ page }) => {
  const executable = "/opt/agents/codex";
  let batch = 0;
  await page.route("**/__test/external-agent", (route) => {
    batch++;
    return route.fulfill({ json: { text: "Written.", taskCopy: `Part ${batch}.` } });
  });
  const skill = {
    version: 1,
    id: "bulletin",
    name: "Bulletin",
    steps: "Write a bulletin from the notes.",
    result: "Markdown",
    scope: "instruction",
    action: "comment",
    format: "draft",
    tools: [],
  };
  await start(page, "One line.", {
    appData: { "writing-skills.json": JSON.stringify([skill]) },
    externalAgent: { executables: [executable], endpoint: "/__test/external-agent" },
  });
  await page.evaluate(async (executable) => {
    const { externalAgent } = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
    await externalAgent.approve(await externalAgent.inspect(executable), "taskCopy");
  }, executable);
  await page.locator(".cm-content").press("ControlOrMeta+A");
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const composer = page.getByRole("region", { name: "Ask AI", exact: true });
  const input = composer.getByRole("textbox", { name: "Instruction" });
  await input.fill("/bulletin ");
  await composer.getByText("Add files or paste text", { exact: true }).click();
  await composer
    .getByRole("textbox", { name: "Pasted material" })
    .fill("# Water\nRidge is open.\n# Trail\nTrail is open.\n");
  await composer.getByRole("button", { name: "Add pasted text", exact: true }).click();
  await showMaterialLimits(composer);
  await composer.getByLabel("Material limit (UTF-8 bytes)").fill("24");
  await composer.getByLabel("Material handling").selectOption("batch");
  await input.press("Enter");
  const received = composer.getByRole("textbox", { name: "AI reply" });
  await expect(received).toHaveValue(/Part 2\./);
  await expect(received).toHaveValue(/Part 1\./);
});
