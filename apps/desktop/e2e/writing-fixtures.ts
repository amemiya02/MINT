import { createServer, type ServerResponse } from "node:http";
import type { Locator, Page } from "@playwright/test";
import type { SavedWritingTask } from "../src/ai/writing-tasks.ts";
import type { MemoryPlatform } from "../src/platform/memory.ts";

type MintWindow = { __MINT_MEMORY_PLATFORM__: MemoryPlatform };

export interface StreamedCall {
  readonly body: { messages: { role: string; content: string }[] };
  /** The JSON (or plain instruction) of the last message. */
  readonly sent: string;
  write(text: string): void;
  finish(text?: string): void;
  disconnect(): void;
  readonly closed: Promise<void>;
}

/** A model endpoint whose replies the test streams piece by piece. */
export async function streamingModel() {
  const calls: StreamedCall[] = [];
  const server = createServer(async (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Headers", "content-type");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.flushHeaders();
    calls.push({
      body,
      sent: body.messages.at(-1).content,
      write: (text) => delta(response, text),
      finish(text = "") {
        delta(response, text, "stop");
        response.end("data: [DONE]\n\n");
      },
      disconnect: () => response.destroy(),
      closed: new Promise((resolve) => response.once("close", resolve)),
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  return {
    address: `http://127.0.0.1:${address.port}/v1`,
    calls,
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

function delta(response: ServerResponse, content: string, finish_reason?: string) {
  response.write(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`,
  );
}

/** Save a model connection directly, so a test about writing does not walk through Settings. */
export function connectModel(page: Page, name: string, address: string) {
  return page.evaluate(
    ([name, address]) =>
      (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.saveModelConnection({
        name,
        address,
        model: "fixture-model",
        apiKey: "",
        lifetime: "session",
      }),
    [name, address] as const,
  );
}

/** Open the line that says what goes to whom, to see and change all of it. */
export async function showSendDetails(composer: Locator) {
  await composer
    .locator("summary")
    .filter({ hasText: /^Sends / })
    .click();
}

/** Open the choices for material that is too long to send whole. */
export async function showMaterialLimits(composer: Locator) {
  await showSendDetails(composer);
  await composer.getByText("Long material", { exact: true }).click();
}

export function savedTasks(page: Page): Promise<SavedWritingTask[]> {
  return page.evaluate(() =>
    [...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.appData]
      .filter(([key]) => key.endsWith("/review.json"))
      .map(([, json]) => JSON.parse(json)),
  );
}

/** Count writes to private app data whose key starts with a prefix, from now on. */
export async function countWrites(page: Page, prefix: string): Promise<() => Promise<number>> {
  await page.evaluate((prefix) => {
    const { appData } = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
    const write = appData.set.bind(appData);
    const counter = window as unknown as { __WRITES__: number };
    counter.__WRITES__ = 0;
    appData.set = (key, value) => {
      if (key.startsWith(prefix)) counter.__WRITES__++;
      return write(key, value);
    };
  }, prefix);
  return () => page.evaluate(() => (window as unknown as { __WRITES__: number }).__WRITES__);
}

/**
 * Record which React components render, through the hook React offers its developer tools.
 * Install before `launch`; read with `renderedComponents`.
 */
export async function watchRenders(page: Page) {
  await page.context().addInitScript(() => {
    interface Fiber {
      type: { name?: string; displayName?: string } | string | null;
      flags: number;
      child: Fiber | null;
      sibling: Fiber | null;
      alternate: Fiber | null;
    }
    const names = new Set<string>();
    function walk(fiber: Fiber, previous: Fiber | null) {
      if (fiber === previous) return;
      const performedWork = 1;
      if (typeof fiber.type === "function" && (!previous || fiber.flags & performedWork))
        names.add((fiber.type as { name: string }).name);
      if (previous && fiber.child === previous.child) return;
      for (let child = fiber.child; child; child = child.sibling) walk(child, child.alternate);
    }
    Object.assign(window, {
      __RENDERED__: names,
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        renderers: new Map(),
        onScheduleFiberRoot() {},
        inject: () => 1,
        onCommitFiberUnmount() {},
        onPostCommitFiberRoot() {},
        onCommitFiberRoot(_id: number, root: { current: Fiber }) {
          walk(root.current, root.current.alternate);
        },
      },
    });
  });
}

/** The components rendered while `act` ran. */
export async function renderedDuring(page: Page, act: () => Promise<void>): Promise<string[]> {
  await page.evaluate(() =>
    (window as unknown as { __RENDERED__: Set<string> }).__RENDERED__.clear(),
  );
  await act();
  return page.evaluate(() =>
    [...(window as unknown as { __RENDERED__: Set<string> }).__RENDERED__].sort(),
  );
}
