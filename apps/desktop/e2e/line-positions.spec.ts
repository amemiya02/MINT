import { expect, test } from "@playwright/test";
import { launch, readFile } from "./memory-platform.ts";

// The editor works out which line is where from the height of what is above it, and does not see
// the margins of the blocks it draws. A block with one shifts every line below it.
const blocks = {
  table: "| a | b |\n| - | - |\n| c | d |\n",
  code: "```js\nconst a = 1;\n```\n",
  math: "$$\na^2 + b^2\n$$\n",
  html: "<div><p>one</p><p>two</p></div>\n",
  image: "![no such image](missing.png)\n",
  quote: "> quoted\n",
  rule: "***\n",
  list: "- a\n- [ ] b\n",
};

for (const [name, block] of Object.entries(blocks)) {
  test(`clicks and the arrow keys find their lines below ${name} blocks`, async ({ page }) => {
    const parts = [1, 2, 3, 4].map((n) => `part ${n}\n\n${block}`).join("\n");
    const text = `${parts}\nfirst\n\nsecond\n\nthird\n`;
    const path = "/notes/blocks.md";
    await page.setViewportSize({ width: 1000, height: 1400 });
    await launch(page, { files: { [path]: text }, openDialogResults: [path], locale: "en-US" });
    await page.keyboard.press("ControlOrMeta+O");
    // The empty part of a line: nothing but the line's place says which one it is.
    const box = await page.getByText("second", { exact: true }).boundingBox();
    if (!box) throw new Error("the line is not on the screen");
    await page.mouse.click(box.x + 400, box.y + box.height / 2);
    await page.keyboard.type(" clicked");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("End");
    await page.keyboard.type(" above");
    await page.keyboard.press("ControlOrMeta+S");
    await expect
      .poll(() => readFile(page, path))
      .toBe(text.replace("first", "first above").replace("second", "second clicked"));
  });
}
