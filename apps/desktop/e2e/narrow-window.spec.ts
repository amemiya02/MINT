// The window at the sizes people tile it to: nothing is cut off and nothing wraps.
import { expect, test } from "@playwright/test";
import { launch } from "./memory-platform.ts";

const manuscript = `---
title: Field journal
tags: [birds, estuary, a-rather-long-tag-that-does-not-break]
---

# Field journal

The estuary was quiet at dawn. We counted forty-one herons before the tide turned.

| Site | Herons counted at first light | Weather | Observer |
| --- | --- | --- | --- |
| North | 41 | Clear and very still | Rowan |
`;

for (const width of [560, 760, 1100]) {
  test(`at ${width}px the text stays in view and the status bar keeps to one row`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 640 });
    await launch(page, {
      files: { "/notes/journal.md": manuscript },
      openFolderDialogResults: ["/notes"],
      openDialogResults: ["/notes/journal.md"],
      locale: "en-US",
    });
    await page.getByRole("button", { name: "Open Folder" }).click();
    await page.keyboard.press("ControlOrMeta+O");
    await expect(page.locator(".cm-content")).toBeFocused();

    const overflow = await page
      .locator(".cm-scroller")
      .evaluate((scroller) => scroller.scrollWidth - scroller.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    const status = page.getByRole("contentinfo");
    // However little room there is, every control is there and has its name.
    for (const name of ["AI", "Annotations", "Track changes"]) {
      await expect(status.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const bar = await status.boundingBox();
    expect(bar?.height).toBeLessThanOrEqual(32);
    // The longest save state, too: nothing leaves the bar or is drawn over its neighbour.
    await page.keyboard.type("x");
    await expect(status).toContainText("Unsaved changes");
    const collisions = await status.evaluate((bar) => {
      const items = [...bar.querySelectorAll("button, .mint-statusbar-readout")]
        .map((item) => ({ name: item.textContent, box: item.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0);
      const edge = bar.getBoundingClientRect().right;
      return items.flatMap(({ name, box }, i) => {
        const limit = items[i + 1]?.box.left ?? edge;
        return box.right > limit + 0.5 ? [`${name} ends at ${box.right}, limit ${limit}`] : [];
      });
    });
    expect(collisions).toEqual([]);

    // A panel that opens under the text stays above the bar.
    await status.getByRole("button", { name: "Annotations", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Annotations" })).toBeVisible();
    const lowest = await status.boundingBox();
    expect((lowest?.y ?? 0) + (lowest?.height ?? 0)).toBe(640);
  });
}

test("the current tab is in view however many are open", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 500 });
  const paths = Array.from({ length: 12 }, (_, i) => `/notes/chapter-${i + 1}.md`);
  await launch(page, {
    files: Object.fromEntries(paths.map((path) => [path, "text"])),
    openDialogResults: paths,
    locale: "en-US",
  });
  for (const path of paths) {
    await page.keyboard.press("ControlOrMeta+O");
    await expect(page.getByRole("tab", { selected: true })).toHaveText(path.slice(7));
  }
  await expect(page.getByRole("tab", { name: "chapter-12.md" })).toBeInViewport({ ratio: 1 });
  // From the last tab, the next one is the first.
  await page.keyboard.press("Control+Tab");
  await expect(page.getByRole("tab", { name: "chapter-1.md", exact: true })).toBeInViewport({
    ratio: 1,
  });
});
