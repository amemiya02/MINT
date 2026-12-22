import { expect, test } from "@playwright/test";
import { externalWrite, launch, readFile } from "./memory-platform.ts";

test("a writer grants access to browse folder properties and open original Markdown", async ({
  page,
}) => {
  const draft = "---\nstatus: draft\nreviewed: false\n---\n\nField notes.\n";
  await launch(page, {
    locale: "en-US",
    openFolderDialogResults: ["/notes"],
    files: {
      "/notes/trips/draft.md": draft,
      "/notes/final.md": "---\nstatus: published\ntopics: [travel, food]\n---\n",
      "/notes/plain.md": "No properties",
      "/other/private.md": "---\nsecret: hidden\n---\n",
    },
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const plugin = settings.getByRole("group", { name: "Property table" });
  const close = settings.getByRole("button", { name: "Close", exact: true });
  await page.keyboard.press("ControlOrMeta+,");
  await expect(plugin).toBeVisible();
  await plugin.getByRole("button", { name: "Install", exact: true }).click();
  await settings.getByRole("button", { name: "Deny access" }).click();
  await close.click();
  const entry = page
    .getByRole("navigation", { name: "Document tools" })
    .getByRole("button", { name: "Property table" });
  await entry.click();
  const view = page.getByRole("complementary", { name: "Property table" });
  await expect(view.getByRole("alert")).toContainText("denied");
  await expect(view.getByRole("row")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+,");
  await plugin.getByRole("button", { name: "Allow access" }).click();
  await close.click();
  await expect(view.getByRole("columnheader")).toHaveText([
    "Document",
    "reviewed",
    "status",
    "topics",
  ]);
  await expect(view.getByRole("row")).toHaveCount(4);
  await expect(view.getByRole("row", { name: /trips\/draft.md/ }).getByRole("cell")).toHaveText([
    "false",
    "draft",
    "—",
  ]);
  await expect(view.getByRole("row", { name: /final.md/ }).getByRole("cell")).toHaveText([
    "—",
    "published",
    "[ travel, food ]",
  ]);
  await expect(view.getByRole("row", { name: /plain.md/ }).getByRole("cell")).toHaveText([
    "—",
    "—",
    "—",
  ]);
  await view.getByRole("button", { name: "trips/draft.md" }).click();
  await expect(page.getByRole("main").getByRole("textbox")).toContainText("Field notes.");
  expect(await readFile(page, "/notes/trips/draft.md")).toBe(draft);
  await page.keyboard.press("ControlOrMeta+,");
  await plugin.getByRole("button", { name: "Disable" }).click();
  await close.click();
  await expect(view).toHaveCount(0);
  await expect(entry).toHaveCount(0);
});

test("a writer sorts wide front matter by any column and scrolls it sideways", async ({ page }) => {
  const header = (priority: string) =>
    `---\nauthor: Li\ncategory: notes\ncreated: 2026-01-02\nlanguage: zh\n${priority}reviewer: Wang\nstatus: draft\nupdated: 2026-02-03\n---\n`;
  await launch(page, {
    locale: "en-US",
    openFolderDialogResults: ["/notes"],
    files: {
      "/notes/chapters/02-methods-and-materials.md": header("priority: 10\n"),
      "/notes/chapters/01-introduction.md": header("priority: 9\n"),
      "/notes/appendix.md": header(""),
    },
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings
    .getByRole("group", { name: "Property table" })
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await settings.getByRole("button", { name: "Allow access" }).click();
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Document tools" })
    .getByRole("button", { name: "Property table" })
    .click();
  const view = page.getByRole("complementary", { name: "Property table" });
  const names = view.getByRole("rowheader");
  await expect(view.getByRole("columnheader")).toHaveCount(9);
  const priority = view.getByRole("columnheader", { name: "priority" });
  await expect(priority).not.toHaveAttribute("aria-sort");
  await priority.getByRole("button").click();
  await expect(priority).toHaveAttribute("aria-sort", "ascending");
  await expect(names).toHaveText([
    "chapters/01-introduction.md",
    "chapters/02-methods-and-materials.md",
    "appendix.md",
  ]);
  await priority.getByRole("button").click();
  await expect(priority).toHaveAttribute("aria-sort", "descending");
  await expect(names).toHaveText([
    "chapters/02-methods-and-materials.md",
    "chapters/01-introduction.md",
    "appendix.md",
  ]);
  const document = view.getByRole("columnheader", { name: "Document" });
  await document.getByRole("button").click();
  await expect(document).toHaveAttribute("aria-sort", "ascending");
  await expect(priority).not.toHaveAttribute("aria-sort");
  await expect(names.first()).toHaveText("appendix.md");
  // Eight keys no longer squeeze a document name to a letter per line: the table scrolls instead.
  const name = view.getByRole("button", { name: "chapters/02-methods-and-materials.md" });
  expect((await name.boundingBox())?.width).toBeGreaterThan(120);
  const scroller = view.locator("table").locator("..");
  expect(await scroller.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
});

test("the open property table follows properties that change on disk", async ({ page }) => {
  await launch(page, {
    locale: "en-US",
    files: { "/notes/a.md": "---\ntags: [travel]\nstatus: draft\n---\n", "/notes/b.md": "Plain" },
    openFolderDialogResults: ["/notes"],
  });
  await page.getByRole("button", { name: "Open Folder…" }).click();
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings
    .getByRole("group", { name: "Property table" })
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await settings.getByRole("button", { name: "Allow access" }).click();
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Property table" }).click();
  const view = page.getByRole("complementary", { name: "Property table" });
  await expect(view.getByRole("row", { name: /a\.md/ })).toContainText("draft");
  await externalWrite(page, "/notes/a.md", "---\nstatus: final\n---\n");
  await expect(view.getByRole("row", { name: /a\.md/ })).toContainText("final");
  await expect(view.getByRole("columnheader")).toHaveText(["Document", "status"]);
});
