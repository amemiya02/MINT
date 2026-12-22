import { describe, expect, it } from "vitest";
import { createModelSender, modelResponseLimit } from "../src/ai/model.ts";

const connection = { address: "http://localhost:1234/v1", model: "test" };
const encoder = new TextEncoder();

/** Stream one event per delta, each wrapped in `padding` bytes of other fields. */
function reply(deltas: readonly string[], padding: number) {
  return createModelSender(async (_request, receive) => {
    receive({ kind: "headers", contentType: "text/event-stream" });
    const extra = "x".repeat(padding);
    for (const content of deltas) {
      const event = JSON.stringify({ id: extra, choices: [{ delta: { content } }] });
      receive({ kind: "data", bytes: encoder.encode(`data: ${event}\n\n`) });
    }
    receive({ kind: "data", bytes: encoder.encode("data: [DONE]\n\n") });
    receive({ kind: "done" });
  })(connection, [{ role: "user", content: "Write" }], { onDelta() {} });
}

describe("the limit on a model's reply", () => {
  it("does not count the JSON around the text", async () => {
    const deltas = Array.from({ length: 3000 }, () => "word ");
    const { text } = await reply(deltas, 1000);
    expect(3000 * 1000).toBeGreaterThan(modelResponseLimit);
    expect(text).toBe("word ".repeat(3000));
  });

  it("stops a reply that never ends", async () => {
    const deltas = Array.from({ length: 5 }, () => "x".repeat(modelResponseLimit / 4));
    await expect(reply(deltas, 0)).rejects.toBe("invalidReply");
  });
});
