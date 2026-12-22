import { expect, type Locator, type Page, test } from "@playwright/test";
import { launch } from "./memory-platform.ts";
import { connectModel, showSendDetails } from "./writing-fixtures.ts";

const mcp = "https://tools.example.test/mcp";
const model = "https://writing.example.test/v1";

test("MCP sends only the reviewed action to the chosen endpoint", async ({ page }) => {
  const calls: unknown[] = [];
  const outcomes: string[] = [];
  const tool = {
    name: "update_entry",
    description: "Replace text in a library entry.",
    inputSchema: { type: "object", properties: { entry: { type: "string" } } },
  };
  const read = { ...tool, name: "read_entry", description: "Read a library entry." };
  await page.route(mcp, async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    if (method === "notifications/initialized") return route.fulfill({ status: 202 });
    if (method === "tools/call") calls.push(params);
    const result =
      method === "initialize"
        ? { protocolVersion: "2025-11-25", capabilities: { tools: {} } }
        : method === "tools/list"
          ? { tools: [tool, read] }
          : { content: [{ type: "text", text: "Updated the authorized entry." }] };
    await route.fulfill({ json: { jsonrpc: "2.0", id, result } });
  });
  await page.route(`${model}/chat/completions`, (route) => {
    const { messages, stream } = route.request().postDataJSON();
    const prompt = messages.at(-1).content;
    if (prompt.includes("Interrupted:")) {
      if (!stream) return route.fulfill({ status: 503 });
      const event = { choices: [{ delta: { content: "The trail reopened this morning." } }] };
      return route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify(event)}\n\n`,
      });
    }
    const outcome = /MCP tool outcome \(source data\): (\{.*\})\. Continue/.exec(prompt)?.[1];
    if (outcome) outcomes.push(JSON.parse(outcome).status);
    const reply = outcome
      ? "Trail update ready."
      : JSON.stringify({
          requestTool: {
            name: prompt.includes("Read:") ? read.name : tool.name,
            arguments: { entry: prompt.includes("Outside") ? "other-entry" : "trail-notes" },
          },
        });
    return route.fulfill({
      json: { choices: [{ message: { content: reply }, finish_reason: "stop" }] },
    });
  });

  const expectedCalls: { name: string; arguments: { entry: string } }[] = [];
  for (const scenario of ["Deny", "Outside", "Approve", "Read", "Interrupted"]) {
    await launch(page, { locale: "en-US" });
    await connectModel(page, "Trail model", model);
    await page.getByRole("button", { name: "Draft with AI" }).click();
    const composer = page.getByRole("form", { name: "Draft with AI" });
    await composer.getByLabel("Drafting instruction").fill(`${scenario}: draft a trail update.`);
    await showSendDetails(composer);
    await composer.getByText("MCP tools", { exact: true }).click();
    await composer.getByLabel("MCP endpoint").fill(mcp);
    await composer.getByRole("button", { name: "Find tools" }).click();
    const selected = scenario === "Read" ? read : tool;
    await composer
      .getByRole("combobox", { name: "MCP tool", exact: true })
      .selectOption(selected.name);
    await expect(composer.getByText(selected.description)).toBeVisible();
    await composer
      .getByRole("combobox", { name: "External effect" })
      .selectOption(scenario === "Read" ? "read" : "modify");
    if (scenario === "Approve" || scenario === "Outside") {
      await composer.getByLabel("Exact arguments to authorize").fill('{"entry":"trail-notes"}');
    }
    expect(calls).toEqual(expectedCalls);
    await composer.getByRole("button", { name: /^Generate draft/ }).click();

    if (scenario === "Deny" || scenario === "Read") {
      const approval = page.getByRole("group", { name: "External tool approval" });
      await expect(approval.getByText(mcp, { exact: true })).toBeVisible();
      await expect(
        approval.getByText(
          scenario === "Read" ? "Read external information" : "Modify an external target",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(approval.getByText(/trail-notes/)).toBeVisible();
      await expect(approval.getByText(/writing\.example\.test/)).toBeVisible();
      expect(calls).toEqual(expectedCalls);
      await approval
        .getByRole("button", {
          name: scenario === "Read" ? "Allow this tool call" : "Deny tool call",
        })
        .click();
    }
    if (scenario === "Interrupted") {
      await expect(composer.getByRole("button", { name: "Retry generation" })).toBeVisible();
      await expect(composer.getByRole("region", { name: "Incomplete reply" })).toHaveText(
        "The trail reopened this morning.",
      );
    } else {
      await expect(page.getByRole("tabpanel")).toContainText("Trail update ready.");
    }
    await expect(page.getByRole("group", { name: "External tool approval" })).toHaveCount(0);
    if (scenario === "Approve" || scenario === "Read") {
      expectedCalls.push({ name: selected.name, arguments: { entry: "trail-notes" } });
    }
    expect(calls).toEqual(expectedCalls);
  }
  expect(outcomes).toEqual(["denied", "outside", "done", "done"]);
});

const local = "http://127.0.0.1:9/v1";
const ran = `post_note ran at ${mcp}.`;

/** One tool that posts a note, and a model that gives these answers one after the other. */
async function noteTool(page: Page, address: string, answers: (string | number | "offline")[]) {
  const tool = { name: "post_note", inputSchema: { type: "object" } };
  const seen = { posted: 0, sent: [] as string[] };
  await page.route(mcp, async (route) => {
    const { id, method } = route.request().postDataJSON();
    if (method === "notifications/initialized") return route.fulfill({ status: 202 });
    if (method === "tools/call") seen.posted++;
    const result =
      method === "initialize"
        ? { protocolVersion: "2025-11-25", capabilities: { tools: {} } }
        : method === "tools/list"
          ? { tools: [tool] }
          : { content: [{ type: "text", text: "Posted." }] };
    await route.fulfill({ json: { jsonrpc: "2.0", id, result } });
  });
  await page.route(`${address}/chat/completions`, (route) => {
    const answer = answers[seen.sent.length] ?? "Nothing more to say.";
    seen.sent.push(route.request().postDataJSON().messages.at(-1).content);
    if (answer === "offline") return route.abort("connectionrefused");
    if (typeof answer === "number") return route.fulfill({ status: answer });
    return route.fulfill({
      json: { choices: [{ message: { content: answer }, finish_reason: "stop" }] },
    });
  });
  return seen;
}
const useTool = JSON.stringify({
  requestTool: { name: "post_note", arguments: { text: "Hello" } },
});

async function askWithTool(page: Page, address: string) {
  await launch(page, {
    locale: "en-US",
    files: { "/draft.md": "One line." },
    openedPaths: [{ path: "/draft.md", kind: "file" }],
  });
  await connectModel(page, "Writer", address);
  await page.locator(".cm-content").press("ControlOrMeta+A");
  await page.getByRole("button", { name: "Ask AI", exact: true }).click();
  const ask = page.getByRole("region", { name: "Ask AI", exact: true });
  const instruction = ask.getByRole("textbox", { name: "Instruction" });
  await instruction.fill("Post a note.");
  await allowNote(ask);
  await instruction.press("Enter");
  return { ask, instruction, retry: ask.getByRole("button", { name: /^Retry generation/ }) };
}

async function allowNote(composer: Locator) {
  await showSendDetails(composer);
  await composer.getByText("MCP tools", { exact: true }).click();
  await composer.getByLabel("MCP endpoint").fill(mcp);
  await composer.getByRole("button", { name: "Find tools" }).click();
  await composer.getByRole("combobox", { name: "MCP tool", exact: true }).selectOption("post_note");
  await composer.getByRole("combobox", { name: "External effect" }).selectOption("send");
  await composer.getByLabel("Exact arguments to authorize").fill('{"text":"Hello"}');
}

test("a message refused for its size keeps its words but not the tool that ran", async ({
  page,
}) => {
  const seen = await noteTool(page, model, [useTool, 413, "All done."]);
  const { ask, instruction } = await askWithTool(page, model);
  await expect(ask.getByText(ran)).toBeVisible();
  await expect(ask.getByText("MCP tool · post_note")).toHaveCount(0);
  await expect(instruction).toHaveValue("Post a note.");
  // They are still there after the panel was closed.
  await ask.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Resume conversation" }).click();
  await expect(instruction).toHaveValue("Post a note.");
  await ask.getByLabel("Scope").selectOption({ label: "Instruction only" });
  await instruction.press("Enter");
  await expect(ask.getByText("All done.")).toBeVisible();
  await expect(instruction).toHaveCount(0);
  expect(seen.sent[2]).not.toContain("requestTool");
  expect(seen.posted).toBe(1);
});

test("a retry tells the model what the tool brought instead of running it again", async ({
  page,
}) => {
  const seen = await noteTool(page, local, ["offline", useTool, "offline", "offline", "All done."]);
  const { ask, instruction, retry } = await askWithTool(page, local);
  // Nothing arrived, so the tool is offered again, and the button says so.
  await expect(retry).toHaveText(
    "Retry generation · Authorize Send manuscript text to another service",
  );
  expect(seen.posted).toBe(0);
  await retry.click();
  await expect(ask.getByText(ran)).toBeVisible();
  await expect(instruction).toHaveCount(0);
  for (const calls of [4, 5]) {
    await expect(retry).toHaveText("Retry generation");
    await retry.click();
    await expect.poll(() => seen.sent.length).toBe(calls);
  }
  await expect(ask.getByText("All done.")).toBeVisible();
  expect(seen.sent[4]).toContain("MCP tool outcome");
  expect(seen.sent[4]).not.toContain("requestTool");
  expect(seen.posted).toBe(1);
});

test("words changed after a failed send stay, without the tool that a retry used", async ({
  page,
}) => {
  const seen = await noteTool(page, local, ["offline", useTool, "All done.", "Another reply."]);
  const { ask, instruction, retry } = await askWithTool(page, local);
  await expect(retry).toBeVisible();
  await instruction.fill("Post a note. Then shorten this.");
  await retry.click();
  await expect(ask.getByText("All done.")).toBeVisible();
  await ask.getByRole("button", { name: "Continue in sidebar" }).click();
  const sidebar = page.getByRole("complementary", { name: "Writing Assistant" });
  const unsent = sidebar.getByRole("textbox", { name: "Instruction" });
  await expect(unsent).toHaveValue("Post a note. Then shorten this.");
  await unsent.press("Enter");
  await expect(sidebar.getByText("Another reply.")).toBeVisible();
  expect(seen.sent[3]).not.toContain("requestTool");
  expect(seen.posted).toBe(1);
});

test("a retry that fails leaves the next message as the author set it up", async ({ page }) => {
  const seen = await noteTool(page, local, ["offline", "offline"]);
  const { ask, instruction, retry } = await askWithTool(page, local);
  await expect(retry).toBeVisible();
  await instruction.fill("Is this clear?");
  await ask.getByLabel("Action").selectOption("comment");
  await retry.click();
  await expect.poll(() => seen.sent.length).toBe(2);
  await expect(retry).toBeVisible();
  await expect(instruction).toHaveValue("Is this clear?");
  await expect(ask.getByLabel("Action")).toHaveValue("comment");
});

test("a tool the author takes back is not offered by a retry", async ({ page }) => {
  const seen = await noteTool(page, local, ["offline", "All done."]);
  const { ask, retry } = await askWithTool(page, local);
  await expect(retry).toContainText("Authorize");
  await showSendDetails(ask);
  await ask.getByText("MCP tool · post_note").last().click();
  await ask.getByRole("combobox", { name: "MCP tool", exact: true }).selectOption("");
  await expect(retry).toHaveText("Retry generation");
  await retry.click();
  await expect(ask.getByText("All done.")).toBeVisible();
  expect(seen.sent[1]).not.toContain("requestTool");
  expect(seen.posted).toBe(0);
});

test("a draft asked for again does not run its tool again", async ({ page }) => {
  const seen = await noteTool(page, local, ["offline", useTool, "offline", "The whole draft."]);
  await launch(page, { locale: "en-US" });
  await connectModel(page, "Writer", local);
  await page.getByRole("button", { name: "Draft with AI" }).click();
  const composer = page.getByRole("form", { name: "Draft with AI" });
  await composer.getByLabel("Drafting instruction").fill("Post a note, then draft.");
  await allowNote(composer);
  const generate = composer.getByRole("button", { name: /^Generate draft/ });
  await generate.click();
  await composer.getByRole("button", { name: /^Retry generation · Authorize/ }).click();
  await expect.poll(() => seen.sent.length).toBe(3);
  await generate.click();
  await expect(page.getByRole("tabpanel")).toContainText("The whole draft.");
  expect(seen.posted).toBe(1);
});

test("a retry refused for its size gives the words back", async ({ page }) => {
  const seen = await noteTool(page, model, [429, 413]);
  const { ask, instruction, retry } = await askWithTool(page, model);
  await expect(instruction).toHaveCount(0);
  await retry.click();
  await expect(instruction).toHaveValue("Post a note.");
  await expect(ask.getByRole("alert")).toContainText("rejected the material");
  expect(seen.sent).toHaveLength(2);
});

test("an Agent proposal can send only the manuscript text the author reviews", async ({ page }) => {
  const path = "/opt/agents/codex";
  const passage = "Publish this excerpt.";
  const tool = {
    name: "send_excerpt",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
  };
  const calls: unknown[] = [];
  const agentPrompts: string[] = [];
  await page.route(mcp, async (route) => {
    const { id, method, params } = route.request().postDataJSON();
    if (method === "notifications/initialized") return route.fulfill({ status: 202 });
    if (method === "tools/call") calls.push(params);
    const result =
      method === "initialize"
        ? { protocolVersion: "2025-11-25", capabilities: { tools: {} } }
        : method === "tools/list"
          ? { tools: [tool] }
          : { content: [{ type: "text", text: "Excerpt sent." }] };
    await route.fulfill({ json: { jsonrpc: "2.0", id, result } });
  });
  await page.route("**/__test/external-tool-agent", (route) => {
    const { request } = route.request().postDataJSON();
    agentPrompts.push(request.instruction);
    return route.fulfill({
      json: {
        text: request.instruction.includes("MCP tool outcome")
          ? "The reviewed excerpt was sent."
          : JSON.stringify({
              requestTool: { name: tool.name, arguments: { text: request.selectedText } },
            }),
      },
    });
  });
  await launch(page, {
    locale: "en-US",
    files: { "/draft.md": `Private paragraph.\n\n${passage}` },
    openedPaths: [{ path: "/draft.md", kind: "file" }],
    externalAgent: { executables: [path], endpoint: "/__test/external-tool-agent" },
  });
  await page.locator(".cm-content").getByText(passage, { exact: true }).click();
  await page.keyboard.press("End");
  for (const _ of passage) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.getByRole("combobox").fill("Ask External Agent");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Ask External Agent" });
  await dialog.getByLabel("Codex executable").fill(path);
  await dialog.getByRole("button", { name: "Inspect Agent" }).click();
  await dialog.getByLabel("Instruction").fill("Publish the selected excerpt.");
  await dialog.getByText("MCP tools", { exact: true }).click();
  await dialog.getByLabel("MCP endpoint").fill(mcp);
  await dialog.getByRole("button", { name: "Find tools" }).click();
  await dialog.getByRole("combobox", { name: "MCP tool", exact: true }).selectOption(tool.name);
  await dialog.getByRole("combobox", { name: "External effect" }).selectOption("send");
  const plan = dialog.getByRole("group", { name: "Task call plan" });
  await expect(dialog.getByRole("group", { name: "Task context to send" })).toContainText(path);
  await expect(plan).toContainText(mcp);
  await expect(plan).toContainText("1 planned writing call");
  await plan.getByLabel("Task call limit").fill("1");
  await dialog.getByRole("button", { name: "Send selection" }).click();
  await dialog.getByRole("button", { name: "Allow and send" }).click();
  const approval = dialog.getByRole("group", { name: "External tool approval" });
  await expect(approval.getByText("Send manuscript text to another service")).toBeVisible();
  await expect(approval.getByText(/Publish this excerpt/)).toBeVisible();
  await expect(approval.getByText(/Private paragraph/)).toHaveCount(0);
  expect(calls).toEqual([]);
  await approval.getByRole("button", { name: "Allow this tool call" }).click();
  const paused = dialog.getByRole("group", { name: "Task paused at call limit" });
  await expect(paused).toContainText(`Next recipient: ${mcp}`);
  expect(calls).toEqual([]);
  expect(agentPrompts).toHaveLength(1);
  await paused.getByRole("button", { name: "Allow one more call" }).click();
  await expect(paused).toContainText(`Calls used: 2`);
  await expect(paused).toContainText(path);
  expect(calls).toEqual([{ name: tool.name, arguments: { text: passage } }]);
  expect(agentPrompts).toHaveLength(1);
  await paused.getByRole("button", { name: "Allow one more call" }).click();
  await expect(dialog.getByRole("textbox", { name: "AI reply" })).toHaveValue(
    "The reviewed excerpt was sent.",
  );
  expect(calls).toEqual([{ name: tool.name, arguments: { text: passage } }]);
  expect(agentPrompts).toHaveLength(2);
});
