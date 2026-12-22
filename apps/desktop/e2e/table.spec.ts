import { expect, test } from "@playwright/test";
import { launch, readFile } from "./memory-platform.ts";

test("edits a table in place and saves only the edited cells", async ({ page }) => {
  const path = "/notes/fruit.md";
  const original = "# Fruit\n\n| Name | Qty |\n|:-----|----:|\n| 苹果 |   3 |\n\nend\n";
  await launch(page, {
    files: { [path]: original },
    openDialogResults: [path],
    locale: "en-US",
  });
  await page.keyboard.press("ControlOrMeta+O");

  const table = page.locator(".cm-mint-table");
  await expect(table.locator("[data-mint-cell]")).toHaveText(["Name", "Qty", "苹果", "3"]);

  // Click into the quantity cell, replace it, then Tab past the last cell to add a row.
  const qty = table.locator('[data-mint-cell="1:1"]');
  await qty.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("30");
  await page.keyboard.press("Tab");
  await expect(table.locator('[data-mint-cell="2:0"]')).toBeFocused();
  await page.keyboard.type("梨");
  await page.keyboard.press("Tab");
  await page.keyboard.type("7");

  await page.keyboard.press("ControlOrMeta+S");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(await readFile(page, path)).toBe(
    "# Fruit\n\n| Name | Qty |\n|:-----|----:|\n| 苹果 |   30 |\n| 梨   | 7   |\n\nend\n",
  );
});

test("the toolbar formats the table, labelled in the UI language", async ({ page }) => {
  const path = "/notes/t.md";
  await launch(page, {
    files: { [path]: "# T\n\n| a | bb |\n|-|-|\n| ccc | d |\n\nend\n" },
    openDialogResults: [path],
    locale: "zh-CN",
  });
  await page.keyboard.press("ControlOrMeta+O");

  await page.locator('[data-mint-cell="1:0"]').click();
  await page.getByRole("button", { name: "格式化表格" }).click();
  await page.keyboard.press("ControlOrMeta+S");
  await expect
    .poll(() => readFile(page, path))
    .toBe("# T\n\n| a   | bb  |\n| --- | --- |\n| ccc | d   |\n\nend\n");
});

test("⌘T inserts a table and puts the cursor in its first cell", async ({ page }) => {
  const path = "/notes/new.md";
  await launch(page, { files: { [path]: "# T\n" }, openDialogResults: [path], locale: "en-US" });
  await page.keyboard.press("ControlOrMeta+O");
  await expect(page.locator(".cm-line").first()).toContainText("T");

  await page.keyboard.press("ControlOrMeta+T");
  await expect(page.locator('[data-mint-cell="0:0"]')).toBeFocused();
  await page.keyboard.type("Name");
  await page.keyboard.press("ControlOrMeta+S");
  await expect
    .poll(() => readFile(page, path))
    .toBe(
      "# T\n\n| Name   |     |     |\n| --- | --- | --- |\n|     |     |     |\n|     |     |     |\n",
    );
});

test("a table's toolbar covers neither the text around the table nor its cells", async ({
  page,
}) => {
  const path = "/notes/toolbar.md";
  await launch(page, {
    files: { [path]: "above\n\n| a | b |\n| - | - |\n| c | d |\n\nbelow\n" },
    openDialogResults: [path],
    locale: "en-US",
  });
  await page.keyboard.press("ControlOrMeta+O");
  const grid = page.locator(".cm-mint-table table");
  const before = await grid.boundingBox();
  const add = page.getByRole("button", { name: "Insert row below" });
  await expect(add).toBeHidden();
  await grid.hover();
  await add.click();
  await expect(page.locator(".cm-mint-table tr")).toHaveCount(3);
  // Showing it moves nothing.
  expect((await grid.boundingBox())?.y).toBe(before?.y);

  // The pointer leaves the table for the blank line above it: that line is what a click reaches.
  await grid.hover();
  const above = await page.getByText("above", { exact: true }).boundingBox();
  if (!above) throw new Error("No line above the table");
  await page.mouse.move(above.x + 20, above.y + above.height * 1.5, { steps: 8 });
  await page.mouse.click(above.x + 20, above.y + above.height * 1.5);
  await page.keyboard.type("between");
  await page.keyboard.press("ControlOrMeta+S");
  await expect
    .poll(() => readFile(page, path))
    .toBe("above\nbetween\n| a | b |\n| - | - |\n|   |   |\n| c | d |\n\nbelow\n");
});
