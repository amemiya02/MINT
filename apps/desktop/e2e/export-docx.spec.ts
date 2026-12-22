import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { launch, readBinaryFile, readFile, savedDialogs, settingsPath } from "./memory-platform.ts";

const manuscript =
  "# Field notes\n\n- First item\n\n| City |\n| --- |\n| Tokyo |\n\n![Map](local%20map.png)\n";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function readDocx(page: Page, path: string) {
  const files = unzipSync(Uint8Array.from((await readBinaryFile(page, path)) ?? []));
  return { xml: strFromU8(files["word/document.xml"] ?? new Uint8Array()), files };
}

async function chooseWord(page: Page, destination: string | null, text = manuscript) {
  await launch(page, {
    files: { "/notes/report.md": text, [settingsPath]: '{"autosave":false}' },
    binaryFiles: { "/notes/local map.png": png },
    openDialogResults: ["/notes/report.md"],
    saveDialogResults: [destination],
    locale: "en-US",
  });
  await page.keyboard.press("ControlOrMeta+O");
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\nDraft addition");
  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.getByRole("option", { name: "Import / Export…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import / Export", exact: true });
  await expect(dialog.getByLabel("Format").locator('option[value="docx"]')).toHaveText("DOCX");
  await dialog.getByLabel("Format").selectOption("docx");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  return dialog;
}

test("exports editable Word structures, an embedded image and unsaved text", async ({ page }) => {
  const dialog = await chooseWord(page, "/notes/share.docx");
  await expect(dialog).toHaveCount(0, { timeout: 30000 });
  expect(await savedDialogs(page)).toEqual(["/notes/report.docx"]);
  const { xml, files } = await readDocx(page, "/notes/share.docx");
  expect(xml).toMatch(/<w:pStyle w:val="Heading1"/i);
  expect(xml).toContain("Field notes");
  expect(xml).toContain("<w:numPr>");
  expect(xml).toContain("First item");
  expect(xml).toContain("<w:tbl>");
  expect(xml).toContain("Tokyo");
  expect(xml).toContain("Draft addition");
  expect(xml).toContain("<w:drawing>");
  const image = Object.keys(files).find((path) => /^word\/media\/.+\.png$/i.test(path));
  expect(Buffer.from(files[image ?? ""] ?? []).toString("base64")).toBe(png);
  expect(await readFile(page, "/notes/report.md")).toBe(manuscript);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("cancelling the DOCX save dialog keeps the draft and original", async ({ page }) => {
  const dialog = await chooseWord(page, null);
  await expect(dialog).toHaveCount(0);
  expect(await readBinaryFile(page, "/notes/report.docx")).toBeUndefined();
  expect(await readFile(page, "/notes/report.md")).toBe(manuscript);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("a failed DOCX write leaves the original and unsaved draft available", async ({ page }) => {
  const dialog = await chooseWord(page, "/missing/share.docx");
  await expect(dialog.getByRole("alert")).toContainText("Could not export");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await readBinaryFile(page, "/missing/share.docx")).toBeUndefined();
  expect(await readFile(page, "/notes/report.md")).toBe(manuscript);
  await expect(page.locator(".cm-content")).toContainText("Draft addition");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
});

test("an image that cannot be read leaves its text in the Word document", async ({ page }) => {
  const text = "# Notes\n\n![Lost map](gone.png)\n\n![Map](local%20map.png)\n";
  const dialog = await chooseWord(page, "/notes/share.docx", text);
  await expect(dialog.getByRole("alert")).toContainText("gone.png", { timeout: 30000 });
  await expect(dialog.getByRole("alert")).not.toContainText("local%20map.png");
  const { xml } = await readDocx(page, "/notes/share.docx");
  expect(xml).toContain("Lost map");
  expect(xml.match(/<w:drawing>/g)).toHaveLength(1);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});
