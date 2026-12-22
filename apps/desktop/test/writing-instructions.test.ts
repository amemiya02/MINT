import { expect, it } from "vitest";
import { writingRecipientChoice, writingRecipients } from "../src/ai/writing-recipients.ts";
import { asksToApply } from "../src/ai/writing-skills.ts";
import { createTranslator } from "../src/i18n/index.ts";
import { createMemoryPlatform } from "../src/platform/memory.ts";

it.each([
  "apply directly",
  "Shorten this, apply directly",
  "Shorten this. Apply directly.",
  "Shorten this\nApply directly",
  "缩短一半，直接改",
  "缩短一半。\n直接改。",
])("skips the preview when asked to: %j", (instruction) => {
  expect(asksToApply(instruction)).toBe(true);
});

it.each([
  "Do not apply directly",
  "Explain what apply directly means",
  "apply directly, but keep the title",
  "不要直接改",
])("shows the edit first otherwise: %j", (instruction) => {
  expect(asksToApply(instruction)).toBe(false);
});

it("tells apart connections that read the same in a list", () => {
  const model = (id: string, name: string, address: string) => ({
    ...{ id, name, address, keySuffix: null },
    lifetime: "session" as const,
  });
  const { available: recipients } = writingRecipients(
    createMemoryPlatform(),
    [
      model("1", "Writer", "https://one.example.test/v1"),
      model("2", "Writer", "https://two.example.test/v1"),
      model("3", "Reviewer", "https://two.example.test/v1"),
    ],
    [],
  );
  const names = recipients.map((recipient) =>
    writingRecipientChoice(createTranslator("en"), recipient, recipients),
  );
  expect(new Set(names).size).toBe(3);
  expect(names[2]).toBe("Reviewer · two.example.test");
});
