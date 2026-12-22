import { expect, test } from "@playwright/test";
import { externalWrite, launch, paneRows, readFile, trackReads } from "./memory-platform.ts";

test("backlinks locate individual Markdown references without changing either document", async ({
  page,
}) => {
  const target = "/notes/report.md";
  const path = "/notes/source.md";
  const source =
    "\uFEFF# Draft\r\n\r\nCompare [first](report.md) and [second][chapter].  \r\n\r\n[chapter]: report.md#results\r\n\r\n`[example](report.md)`";
  await launch(page, {
    files: { [target]: "# Results", [path]: source },
    openFolderDialogResults: ["/notes"],
    locale: "en-US",
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await page.getByRole("treeitem", { name: "report.md" }).click();
  await page.getByRole("button", { name: "Backlinks", exact: true }).click({ timeout: 3000 });
  const results = paneRows(page.getByRole("complementary", { name: "Backlinks" }));
  await expect(results).toHaveCount(2);
  await expect(results.nth(1)).toContainText("source.md");
  await expect(results.nth(1)).toContainText("Compare");
  await results.nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveTitle("source.md — MINT");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("[second][chapter]");
  expect(await readFile(page, path)).toBe(source);
  expect(await readFile(page, target)).toBe("# Results");
});

test("the open backlink list tracks source changes on disk", async ({ page }) => {
  const path = "/notes/draft.md";
  const target = "/notes/report.md";
  await launch(page, {
    files: { [target]: "# Results", [path]: "Discuss [report](report.md)." },
    openFolderDialogResults: ["/notes"],
    locale: "en-US",
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await page.getByRole("treeitem", { name: "report.md" }).click();
  await page.getByRole("button", { name: "Backlinks", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Backlinks" });
  await expect(paneRows(panel)).toContainText("Discuss");
  await externalWrite(page, path, "No citation.");
  await expect(panel).toContainText("No backlinks.");
  await externalWrite(page, path, "See [revised](./report.md#results).");
  await panel.getByRole("button", { name: /revised/ }).click();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("[revised](./report.md#results)");
});

test("saving a document reads nothing else again, whichever pane shows the folder", async ({
  page,
}) => {
  const files: Record<string, string> = { "/notes/target.md": "Target\n" };
  for (let i = 0; i < 300; i++) files[`/notes/x${i}.md`] = i % 100 ? "Text" : "[t](target.md)";
  await launch(page, { files, openFolderDialogResults: ["/notes"], locale: "en-US" });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await page.getByRole("treeitem", { name: "target.md" }).click();
  const tools = page.getByRole("navigation", { name: "Document tools" });
  await tools.getByRole("button", { name: "Backlinks" }).click();
  const panel = page.getByRole("complementary", { name: "Backlinks" });
  await expect(paneRows(panel)).toHaveCount(3);

  const reads = await trackReads(page);
  await page.getByRole("main").getByRole("textbox").click();
  await page.keyboard.type("x");
  await expect.poll(() => readFile(page, "/notes/target.md")).toContain("x");
  await externalWrite(page, "/notes/x1.md", "[now](target.md)");
  await expect(paneRows(panel)).toHaveCount(4);
  const again = new Set(await reads());
  expect([...again].sort()).toEqual(["/notes/target.md", "/notes/x1.md"]);

  // Coming back to the pane reads nothing at all.
  const before = (await reads()).length;
  await tools.getByRole("button", { name: "Bookmarks" }).click();
  await tools.getByRole("button", { name: "Backlinks" }).click();
  await expect(paneRows(panel)).toHaveCount(4);
  expect((await reads()).length).toBe(before);
});
