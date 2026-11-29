import { describe, expect, it } from "vitest";
import { fitReplacement, selectionEdits } from "../src/ai/selection-edits.ts";

describe("fitReplacement", () => {
  it("drops the line breaks a model puts around an inline replacement", () => {
    expect(fitReplacement("我们目前正在开展对这份草稿的审阅工作", "\n我们正在审阅该草稿。\n")).toBe(
      "我们正在审阅该草稿。",
    );
    expect(fitReplacement("Old copy.", "\r\nNew copy.\r\n")).toBe("New copy.");
  });

  it("keeps line breaks the original selection has at its edges", () => {
    expect(fitReplacement("First.\n\nSecond.\n", "One.\n\nTwo.\n")).toBe("One.\n\nTwo.\n");
    expect(fitReplacement("\nIndented start", "\nNew start")).toBe("\nNew start");
  });

  it("keeps inner paragraphs and an empty replacement", () => {
    expect(fitReplacement("A sentence", "A sentence\n\nA new paragraph")).toBe(
      "A sentence\n\nA new paragraph",
    );
    expect(fitReplacement("Delete me", "")).toBe("");
  });
});

describe("selectionEdits", () => {
  it("replaces an inline selection without splitting its paragraph", () => {
    const [edit] = selectionEdits("审阅工作", "\n审阅。\n");
    expect(edit?.after).toBe("审阅。");
  });
});
