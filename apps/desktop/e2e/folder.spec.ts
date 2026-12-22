import { expect, type Page, test } from "@playwright/test";
import {
  directoriesRead,
  externalRemove,
  externalWrite,
  launch,
  listPaths,
  readAppData,
  readFile,
  trashed,
} from "./memory-platform.ts";

const folder = "/notes";
const files = {
  "/notes/todo.md": "# Todo\n",
  "/notes/ideas.markdown": "# Ideas\n",
  "/notes/photo.png": "not really a png",
  "/notes/.git/HEAD": "ref: refs/heads/main\n",
  "/notes/journal/2026.md": "# 2026\n",
  "/elsewhere/loose.md": "# Loose\n",
};

async function openFolder(page: Page) {
  await launch(page, { files, openFolderDialogResults: [folder], locale: "en-US" });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await expect(page.getByRole("tree", { name: "notes" })).toBeVisible();
}

const item = (page: Page, name: string) => page.getByRole("treeitem", { name, exact: true });
const editor = (page: Page) => page.getByRole("main").getByRole("textbox");

test("opening a folder shows its file tree, highlighting Markdown documents", async ({ page }) => {
  await openFolder(page);

  await expect(item(page, "todo.md")).toBeVisible();
  await expect(item(page, "ideas.markdown")).toBeVisible();
  await expect(item(page, "journal")).toHaveAttribute("aria-expanded", "false");
  // Other files are listed but not offered as documents; hidden entries are not listed.
  await expect(item(page, "photo.png")).toHaveAttribute("aria-disabled", "true");
  await expect(item(page, "todo.md")).not.toHaveAttribute("aria-disabled", "true");
  await expect(item(page, ".git")).toHaveCount(0);

  await item(page, "journal").click();
  await expect(item(page, "journal")).toHaveAttribute("aria-expanded", "true");
  await item(page, "2026.md").click();
  await expect(editor(page)).toContainText("# 2026");
  await expect(page).toHaveTitle("2026.md — MINT");
  await expect(item(page, "2026.md")).toHaveAttribute("aria-selected", "true");

  await item(page, "todo.md").click();
  await expect(editor(page)).toContainText("# Todo");
});

test("documents opened from the tree open in tabs and keep their edits", async ({ page }) => {
  await openFolder(page);
  await item(page, "todo.md").click();
  const text = editor(page);
  await expect(text).toContainText("# Todo");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("- milk");

  await item(page, "ideas.markdown").click();
  await expect(text).toContainText("# Ideas");
  await expect(page.getByRole("tab")).toHaveCount(2);

  // Choosing an open document in the tree shows its existing tab.
  await item(page, "todo.md").click();
  await expect(text).toContainText("milk");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(page.getByRole("tab", { name: "todo.md" })).toHaveAttribute("aria-selected", "true");
});

test("create, rename and delete documents and folders from the sidebar", async ({ page }) => {
  await openFolder(page);

  // New document in the folder root: it is created empty and opened.
  await page.getByRole("button", { name: "New Document" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("Untitled.md");
  await name.fill("draft");
  await name.press("Enter");
  await expect(item(page, "draft.md")).toBeVisible();
  expect(await readFile(page, "/notes/draft.md")).toBe("");
  await expect(page).toHaveTitle("draft.md — MINT");

  // New folder, then a document inside it via the context menu.
  await page.getByRole("button", { name: "New Folder" }).click();
  await name.fill("drafts");
  await name.press("Enter");
  await expect(item(page, "drafts")).toBeVisible();
  await item(page, "drafts").click({ button: "right" });
  await page.getByRole("menuitem", { name: "New Document" }).click();
  await name.fill("inner.md");
  await name.press("Enter");
  await expect(item(page, "inner.md")).toBeVisible();
  expect(await readFile(page, "/notes/drafts/inner.md")).toBe("");

  // Rename a document that is open: the editor keeps it and saves to the new path.
  await item(page, "inner.md").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(name).toHaveValue("inner.md");
  await name.fill("final.md");
  await name.press("Enter");
  await expect(item(page, "final.md")).toBeVisible();
  await expect(item(page, "inner.md")).toHaveCount(0);
  await expect(page).toHaveTitle("final.md — MINT");
  await editor(page).click();
  await page.keyboard.type("Done");
  await page.keyboard.press("ControlOrMeta+S");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await readFile(page, "/notes/drafts/final.md")).toBe("Done");
  expect(await readFile(page, "/notes/drafts/inner.md")).toBeUndefined();

  // Rename a folder with F2.
  await item(page, "drafts").focus();
  await page.keyboard.press("F2");
  await name.fill("published");
  await name.press("Enter");
  await expect(item(page, "published")).toBeVisible();
  expect(await readFile(page, "/notes/published/final.md")).toBe("Done");

  // Delete moves to the system trash.
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Move to Trash" });
  await item(page, "todo.md").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await confirm.click();
  await expect(item(page, "todo.md")).toHaveCount(0);
  await item(page, "published").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await confirm.click();
  await expect(item(page, "published")).toHaveCount(0);
  expect(await trashed(page)).toEqual(["/notes/todo.md", "/notes/published"]);
  expect(await readFile(page, "/notes/published/final.md")).toBeUndefined();
});

test("a name that is already taken is reported and nothing is overwritten", async ({ page }) => {
  await openFolder(page);

  await item(page, "ideas.markdown").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("todo.md");
  await name.press("Enter");

  await expect(page.getByRole("alert")).toContainText("todo.md");
  expect(await readFile(page, "/notes/todo.md")).toBe("# Todo\n");
  expect(await readFile(page, "/notes/ideas.markdown")).toBe("# Ideas\n");
});

test("the file tree follows changes made outside MINT", async ({ page }) => {
  await openFolder(page);
  await item(page, "journal").click();

  await externalWrite(page, "/notes/from-git.md", "# Pulled\n");
  await externalWrite(page, "/notes/journal/2027.md", "# 2027\n");
  await externalRemove(page, "/notes/todo.md");

  await expect(item(page, "from-git.md")).toBeVisible();
  await expect(item(page, "2027.md")).toBeVisible();
  await expect(item(page, "todo.md")).toHaveCount(0);
});

test("a change outside MINT re-reads only the directory it happened in", async ({ page }) => {
  await launch(page, {
    files: {
      ...files,
      "/notes/.gitignore": "build/\n",
      "/notes/archive/old.md": "# Old\n",
      "/notes/journal/deep/day.md": "# Day\n",
    },
    openFolderDialogResults: [folder],
    locale: "en-US",
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await item(page, "journal").click();
  await item(page, "archive").click();
  await item(page, "deep").click();
  await expect(item(page, "day.md")).toBeVisible();
  await expect(item(page, "old.md")).toBeVisible();
  const before = (await directoriesRead(page)).length;

  // git's own files and ignored build output never reach the tree.
  await externalWrite(page, "/notes/.git/index", "x");
  await externalWrite(page, "/notes/build/out.o", "x");
  await externalWrite(page, "/notes/journal/2027.md", "# 2027\n");
  await expect(item(page, "2027.md")).toBeVisible();
  // Let any further re-read happen before counting.
  await page.waitForTimeout(500);
  expect((await directoriesRead(page)).slice(before)).toEqual(["/notes/journal"]);

  // A new directory deep in a collapsed one shows up in its nearest listed ancestor.
  await externalWrite(page, "/notes/drafts/idea.md", "# Idea\n");
  await expect(item(page, "drafts")).toBeVisible();
  await page.waitForTimeout(500);
  expect((await directoriesRead(page)).slice(before + 1)).toEqual(["/notes"]);
});

test("opens the Folder with one listing and a Sidebar rename leaves sibling listings alone", async ({
  page,
}) => {
  await launch(page, {
    files: { ...files, "/notes/archive/old.md": "# Old" },
    openFolderDialogResults: [folder],
    locale: "en-US",
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await expect(item(page, "journal")).toBeVisible();
  expect((await directoriesRead(page)).filter((path) => path === folder)).toEqual([folder]);

  await item(page, "journal").click();
  await item(page, "archive").click();
  await expect(item(page, "old.md")).toBeVisible();
  await item(page, "2026.md").click();
  const before = (await directoriesRead(page)).length;
  await item(page, "2026.md").press("F2");
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("year.md");
  await name.press("Enter");
  await expect(item(page, "year.md")).toBeVisible();
  await expect(page).toHaveTitle("year.md — MINT");
  // Include any read triggered by the watcher's echo of the local rename.
  await page.waitForTimeout(500);
  expect(new Set((await directoriesRead(page)).slice(before))).toEqual(new Set(["/notes/journal"]));
});

test("the sidebar can be hidden and shown again", async ({ page }) => {
  await openFolder(page);
  const tree = page.getByRole("tree", { name: "notes" });

  await page.keyboard.press("ControlOrMeta+Shift+L");
  await expect(tree).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+L");
  await expect(tree).toBeVisible();
});

test("recently opened documents and folders are kept in the app data directory", async ({
  page,
}) => {
  await launch(page, {
    files,
    openFolderDialogResults: [folder],
    openDialogResults: ["/elsewhere/loose.md"],
    locale: "en-US",
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await item(page, "todo.md").click();
  await page.keyboard.press("ControlOrMeta+O");
  await expect(page).toHaveTitle("loose.md — MINT");

  const stored = JSON.parse((await readAppData(page, "recent.json")) ?? "null");
  expect(stored).toEqual({
    documents: ["/elsewhere/loose.md", "/notes/todo.md"],
    folders: ["/notes"],
    commands: [],
    exports: [],
  });

  // A fresh start lists them on the welcome screen.
  await launch(page, {
    files,
    appData: { "recent.json": JSON.stringify(stored) },
    locale: "en-US",
  });
  const recent = page.getByRole("region", { name: "Recent" });
  await expect(recent.getByRole("button", { name: /loose\.md/ })).toBeVisible();
  await recent.getByRole("button", { name: /^notes/ }).click();
  await expect(item(page, "todo.md")).toBeVisible();
  await page.getByRole("button", { name: "Hide Sidebar" }).click();
  await expect(page.getByRole("tree")).toBeHidden();
});

test("MINT writes no hidden files or private data into the folder", async ({ page }) => {
  await openFolder(page);
  const before = await listPaths(page);

  await item(page, "todo.md").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("- eggs");
  await page.keyboard.press("ControlOrMeta+S");
  await page.getByRole("button", { name: "New Document" }).click();
  await page.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect(item(page, "Untitled.md")).toBeVisible();
  await item(page, "journal").click();
  await item(page, "2026.md").click();

  const added = (await listPaths(page)).filter((p) => !before.includes(p));
  expect(added).toEqual(["/notes/Untitled.md"]);
  const hidden = (await listPaths(page)).filter(
    (p) => p.startsWith(`${folder}/`) && p.split("/").some((s) => s.startsWith(".")),
  );
  expect(hidden).toEqual(["/notes/.git", "/notes/.git/HEAD"]);
  expect(await readAppData(page, "recent.json")).toContain("/notes");
});

test("an input method keeps its Enter while a name is being composed", async ({ page }) => {
  await openFolder(page);
  await item(page, "todo.md").press("F2");
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("daiban");
  await name.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
  await name.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true });
  await expect(name).toBeVisible();
  await name.fill("待办.md");
  await name.press("Enter");
  await expect(item(page, "待办.md")).toBeVisible();
  expect(await readFile(page, "/notes/待办.md")).toBe("# Todo\n");
});

test("moving to the trash asks first, and the focus stays in the tree", async ({ page }) => {
  await openFolder(page);
  await item(page, "photo.png").focus();
  await page.keyboard.press("Delete");
  const question = page.getByRole("dialog", { name: "Move “photo.png” to the trash?" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(item(page, "photo.png")).toBeFocused();
  expect(await trashed(page)).toEqual([]);

  await page.keyboard.press("Delete");
  await question.getByRole("button", { name: "Move to Trash" }).click();
  await expect(item(page, "photo.png")).toHaveCount(0);
  expect(await trashed(page)).toEqual(["/notes/photo.png"]);
  // The next row takes the place of the one that is gone.
  await expect(item(page, "todo.md")).toBeFocused();
});

test("the keyboard moves through the tree and comes back to a renamed row", async ({ page }) => {
  await openFolder(page);
  const journal = item(page, "journal");
  await journal.focus();
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "2026.md")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "2026.md")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(journal).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "2026.md")).toBeFocused();

  await page.keyboard.press("F2");
  await page.keyboard.press("Escape");
  await expect(item(page, "2026.md")).toBeFocused();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Name" }).fill("year.md");
  await page.keyboard.press("Enter");
  await expect(item(page, "year.md")).toBeFocused();

  // Tab leaves the tree in one step and comes back to the same row.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("treeitem").and(page.locator(":focus"))).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(item(page, "year.md")).toBeFocused();
});

test("another window's recent documents are kept", async ({ page }) => {
  await openFolder(page);
  await page.evaluate(() => {
    const { appData } = (
      window as unknown as { __MINT_MEMORY_PLATFORM__: { appData: Map<string, string> } }
    ).__MINT_MEMORY_PLATFORM__;
    appData.set("recent.json", '{"documents":["/elsewhere/loose.md"],"folders":["/notes"]}');
  });
  await item(page, "todo.md").click();
  await expect
    .poll(async () => JSON.parse((await readAppData(page, "recent.json")) ?? "{}").documents)
    .toEqual(["/notes/todo.md", "/elsewhere/loose.md"]);
});

test("a large folder renders the rows in sight, and more as the user scrolls", async ({ page }) => {
  const many: Record<string, string> = {};
  for (let i = 0; i < 2000; i++) many[`/notes/${String(i).padStart(4, "0")}.md`] = "";
  await launch(page, { files: many, openFolderDialogResults: [folder], locale: "en-US" });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await expect(item(page, "0000.md")).toBeVisible();
  const rows = page.getByRole("treeitem");
  expect(await rows.count()).toBeLessThan(700);
  await expect(async () => {
    await rows.last().scrollIntoViewIfNeeded();
    await expect(item(page, "1999.md")).toBeVisible({ timeout: 100 });
  }).toPass();
});
