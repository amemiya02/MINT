import type { Locator, Page } from "@playwright/test";
import type { MemoryPlatform, MemoryPlatformOptions } from "../src/platform/memory.ts";

export {
  memoryRecoveryDir as recoveryDir,
  memorySettingsPath as settingsPath,
  memoryThemesPath as themesPath,
} from "../src/platform/memory.ts";

// Page functions are serialised into the browser, so they reach the platform through `window`.
type MintWindow = {
  __MINT_MEMORY__: MemoryPlatformOptions;
  __MINT_MEMORY_PLATFORM__: MemoryPlatform;
};

/**
 * Start the shell with an in-memory platform seeded with files, dialog answers and locale.
 * Windows opened later in the same browser context start from the same seed.
 */
export async function launch(page: Page, options: MemoryPlatformOptions = {}): Promise<void> {
  await page.context().addInitScript((seed) => {
    (window as unknown as MintWindow).__MINT_MEMORY__ = seed;
  }, options);
  await page.goto("/");
  await started(page);
}

/** Start the shell again, as after quitting. Only the browser's own storage is kept. */
export async function restart(page: Page): Promise<void> {
  await page.reload();
  await started(page);
}

/** The first render installs the application's menu and keyboard accelerators. */
async function started(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__?.menu.length > 0,
  );
}

/** Messages of the question dialogs (e.g. "save changes?") shown so far. */
export function questionsAsked(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.questions,
  ]);
}

/** Read a file back from the in-memory platform. */
export function readFile(page: Page, path: string): Promise<string | undefined> {
  return page.evaluate(
    (p) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.files.get(p),
    path,
  );
}

/** Read the plain text the shell copied to the in-memory clipboard. */
export function readClipboardText(page: Page): Promise<string> {
  return page.evaluate(() =>
    (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.readClipboardText(),
  );
}

/** Every file and directory path that exists in the in-memory platform, sorted. */
export function listPaths(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.listPaths(),
  );
}

/** The directories the shell listed so far, in order. */
export function directoriesRead(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.directoriesRead,
  ]);
}

/** Paths moved to the trash, in order. */
export function trashed(page: Page): Promise<string[]> {
  return page.evaluate(() => [...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.trash]);
}

/** Read a file from MINT's app data directory. */
export function readAppData(page: Page, name: string): Promise<string | undefined> {
  return page.evaluate(
    (n) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.appData.get(n),
    name,
  );
}

/** Change a file the way another program would. */
export function externalWrite(page: Page, path: string, text: string): Promise<void> {
  return page.evaluate(
    ([p, t]) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.externalWrite(p, t),
    [path, text] as const,
  );
}

/** Change a file the way another program would, before its watcher has reported the change. */
export function unreportedWrite(page: Page, path: string, text: string): Promise<void> {
  return page.evaluate(
    ([p, t]) => {
      (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.files.set(p, t);
    },
    [path, text] as const,
  );
}

/**
 * Keep every question dialog of the pages opened after this on screen until the returned function
 * is called, so a test can act while the user is still deciding. Call it before `launch`.
 */
export async function holdQuestions(page: Page): Promise<() => Promise<void>> {
  await page.addInitScript(() => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let platform: MemoryPlatform;
    Object.defineProperty(window, "__MINT_MEMORY_PLATFORM__", {
      get: () => platform,
      set(created: MemoryPlatform) {
        platform = created;
        const ask = created.showQuestionDialog;
        created.showQuestionDialog = async (options) => {
          await held;
          return ask(options);
        };
      },
    });
    Object.assign(window, { answerQuestions: release });
  });
  return () =>
    page.evaluate(() => (window as unknown as { answerQuestions: () => void }).answerQuestions());
}

/** From now on, note every document the shell reads; the returned function lists them so far. */
export async function trackReads(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const platform = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
    const read = platform.readTextFile;
    const paths: string[] = [];
    platform.readTextFile = (path) => {
      paths.push(path);
      return read.call(platform, path);
    };
    Object.assign(window, { documentsRead: paths });
  });
  return () =>
    page.evaluate(() => [...(window as unknown as { documentsRead: string[] }).documentsRead]);
}

/** Make a method of the platform fail, for every call or for those whose first argument is `path`. */
export function failCalls(
  page: Page,
  method: "writeTextFile" | "searchFolder",
  reason: string,
  path?: string,
): Promise<void> {
  return page.evaluate(
    ([name, message, only]) => {
      const platform = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
      const call = platform[name] as (...args: unknown[]) => Promise<unknown>;
      Object.assign(platform, {
        [name]: (...args: unknown[]) =>
          only === undefined || args[0] === only
            ? Promise.reject(new Error(message))
            : call.apply(platform, args),
      });
    },
    [method, reason, path] as const,
  );
}

/** Delete a file or directory the way another program would. */
export function externalRemove(page: Page, path: string): Promise<void> {
  return page.evaluate(
    (p) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.externalRemove(p),
    path,
  );
}

/** Remove an Agent's approval while the Settings window still has it selected. */
export function forgetExternalAgent(page: Page, path: string): Promise<void> {
  return page.evaluate(
    (p) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.externalAgent.forget(p),
    path,
  );
}

/** URLs the shell asked the in-memory platform to open externally. */
export function openedUrls(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => [
    ...(window as unknown as { __MINT_MEMORY_PLATFORM__: { openedUrls: readonly string[] } })
      .__MINT_MEMORY_PLATFORM__.openedUrls,
  ]);
}

/** Rename or move a file or directory the way another program would. */
export function externalRename(page: Page, from: string, to: string): Promise<void> {
  return page.evaluate(
    ([f, t]) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.externalRename(f, t),
    [from, to] as const,
  );
}

export interface MenuSnapshot {
  readonly label: string;
  readonly items: readonly { id: string; label: string; accelerator: string | null }[];
}

/** The application menu the shell installed: its command items, per submenu. */
export function menu(page: Page): Promise<MenuSnapshot[]> {
  return page.evaluate(() =>
    (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.menu.map((m) => ({
      label: m.label,
      items: m.items.flatMap((i) =>
        i.kind === "command"
          ? [{ id: i.id, label: i.label, accelerator: i.accelerator ?? null }]
          : [],
      ),
    })),
  );
}

/**
 * Change a file as another program would. Watchers are notified, so this is how
 * tests edit settings.json behind MINT's back.
 */
export async function writeFile(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    ([p, t]) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.writeTextFile(p, t),
    [path, text] as const,
  );
}

/** Read a binary file (an asset such as an image) back from the in-memory platform, as bytes. */
export function readBinaryFile(page: Page, path: string): Promise<number[] | undefined> {
  return page.evaluate((p) => {
    const data = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.binaryFiles.get(p);
    return data && [...data];
  }, path);
}

/** Every file the in-memory platform holds, keyed by path (documents, settings, recovery area). */
export function files(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() =>
    Object.fromEntries((window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.files),
  );
}

/** Activate a native menu item by its command id, as a click in the menu bar would. */
export async function runMenuItem(page: Page, id: string): Promise<void> {
  await page.evaluate(
    (menuId) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.runMenuItem(menuId),
    id,
  );
}

/** Open the saved writing tasks of every document. */
export async function openAllWritingTasks(page: Page) {
  await runMenuItem(page, "edit.writingTasks");
  // An open document shows its own tasks first.
  const own = page.getByRole("dialog", { name: "Writing tasks", exact: true });
  if (await own.isVisible()) await own.getByRole("button", { name: "All writing tasks" }).click();
}

/** Ask AI about the selection, or in a new document, and list the writing skills. */
export async function openWritingSkills(page: Page) {
  await runMenuItem(page, "edit.askAI");
  await page.getByLabel("Instruction", { exact: true }).fill("/");
}

/** Open the export dialog and choose the format with this value. */
/** What a pane lists as buttons, without the one that hides the pane. */
export function paneRows(pane: Locator): Locator {
  return pane.getByRole("button", { name: /^(?!Hide Sidebar$)/ });
}

export async function openExport(page: Page, format: string): Promise<Locator> {
  await runMenuItem(page, "file.export");
  const dialog = page.getByRole("dialog");
  await dialog.locator("select").first().selectOption(format);
  return dialog;
}

/** Versions MINT has installed (and restarted into) so far. */
export function updatesInstalled(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.updatesInstalled,
  ]);
}

/** The paths each save dialog suggested so far, in order. */
export function savedDialogs(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.saveDialogs,
  ]);
}

/** Hand documents or folders to MINT from outside, as a double-click in the file manager would. */
export async function openFromOutside(
  page: Page,
  paths: readonly { path: string; kind: "file" | "directory" }[],
): Promise<void> {
  await page.evaluate(
    (p) => (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.openFromOutside(p),
    paths,
  );
}

/** The documents sent to the printer so far, in order. */
export function printedDocuments(page: Page): Promise<{ html: string; title: string }[]> {
  return page.evaluate(() => [
    ...(window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__.printed,
  ]);
}

/** Supply the selected package through the same in-memory disk as document dialogs. */
export async function pickFile(
  page: Page,
  button: Locator,
  file: { name: string; buffer: Buffer; mimeType: string },
) {
  await page.evaluate(
    ({ name, bytes }) => {
      const disk = (window as unknown as MintWindow).__MINT_MEMORY_PLATFORM__;
      const path = `/packages/${name}`;
      disk.binaryFiles.set(path, Uint8Array.from(bytes));
      disk.fileDialogResults.push(path);
    },
    { name: file.name, bytes: [...file.buffer] },
  );
  await button.click();
}

/** Choose the connection called `name`: a list shows it with its host or version only. */
export async function chooseConnection(list: Locator, name: string) {
  const option = list.locator("option:enabled", { hasText: name });
  await list.selectOption((await option.getAttribute("value")) ?? []);
}
