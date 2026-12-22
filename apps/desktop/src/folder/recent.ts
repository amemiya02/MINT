import { useCallback, useEffect, useRef, useState } from "react";
import { rebasePath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";

/** What was used last, most recent first. Kept in the app data directory. */
export interface RecentList {
  readonly documents: readonly string[];
  readonly folders: readonly string[];
  /** Ids of the entries chosen in the command palette. */
  readonly commands: readonly string[];
  /** Formats documents were exported as. */
  readonly exports: readonly string[];
}

const fileName = "recent.json";
const limit = 10;
const empty: RecentList = { documents: [], folders: [], commands: [], exports: [] };

function parseRecent(text: string | null): RecentList {
  try {
    const parsed: unknown = JSON.parse(text ?? "null");
    const list = (value: unknown) =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
    if (typeof parsed !== "object" || parsed === null) return empty;
    const record = parsed as Record<string, unknown>;
    return {
      documents: list(record.documents),
      folders: list(record.folders),
      commands: list(record.commands),
      exports: list(record.exports),
    };
  } catch {
    // A damaged list is not worth bothering the user about.
    return empty;
  }
}

function remember(list: readonly string[], item: string): string[] {
  return [item, ...list.filter((other) => other !== item)].slice(0, limit);
}

export function useRecent(platform: Platform) {
  const [recent, setRecent] = useState<RecentList>(empty);
  /** Changes are made one after another, so concurrent calls never lose each other's entries. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const update = useCallback(
    (change: (list: RecentList) => RecentList) => {
      queue.current = queue.current.then(async () => {
        try {
          // Another window may change the list at any time: build on what it holds now.
          for (;;) {
            const text = await platform.readAppData(fileName);
            const next = change(parseRecent(text));
            const nextText = JSON.stringify(next);
            setRecent(next);
            if (nextText === text) return;
            if (await platform.compareAndWriteAppData(fileName, text, nextText)) return;
          }
        } catch {
          // Failing to update the recent list must not interrupt opening a file.
        }
      });
    },
    [platform],
  );

  useEffect(() => {
    void platform.readAppData(fileName).then(
      (text) => setRecent(parseRecent(text)),
      () => {},
    );
  }, [platform]);

  const add = useCallback(
    (kind: keyof RecentList, item: string) =>
      update((list) => ({ ...list, [kind]: remember(list[kind], item) })),
    [update],
  );

  /** A document or folder was renamed: entries at or under `from` follow it to `to`. */
  const renamed = useCallback(
    (from: string, to: string) => {
      const follow = (paths: readonly string[]) => [
        ...new Set(paths.map((path) => rebasePath(path, from, to))),
      ];
      update((list) => ({
        ...list,
        documents: follow(list.documents),
        folders: follow(list.folders),
      }));
    },
    [update],
  );

  return { recent, add, renamed };
}
