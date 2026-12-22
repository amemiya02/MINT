import { expect, it } from "vitest";
import { saveWritingPreference, writingPreferencesFile } from "../src/ai/writing-preferences.ts";
import { createMemoryPlatform } from "../src/platform/memory.ts";

const tone = { key: "tone", folder: null, topic: "Tone", guidance: "Plain" };

it("keeps a preference that another window saves at the same time", async () => {
  const platform = createMemoryPlatform();
  await Promise.all([
    saveWritingPreference(platform, tone),
    saveWritingPreference(platform, { ...tone, folder: "/notes" }),
    saveWritingPreference(platform, { ...tone, key: "length", topic: "Length" }),
  ]);
  await saveWritingPreference(platform, { ...tone, guidance: "Warm" });

  const saved = JSON.parse((await platform.readAppData(writingPreferencesFile)) ?? "[]");
  expect(saved).toHaveLength(3);
  expect(saved.at(-1)).toEqual({ ...tone, guidance: "Warm" });
});

it("does not replace a file it cannot read", async () => {
  const platform = createMemoryPlatform();
  await platform.writeAppData(writingPreferencesFile, "{");
  await expect(saveWritingPreference(platform, tone)).rejects.toThrow();
  expect(await platform.readAppData(writingPreferencesFile)).toBe("{");
});
