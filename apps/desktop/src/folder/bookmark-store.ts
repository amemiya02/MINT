import { rebasePath } from "../paths.ts";

// One key per absolute path keeps additions and removals independent across windows.
const prefix = "mint.bookmark:";
const changed = "mint-bookmark-change";

function stored(): string[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();
}

let paths: readonly string[] = [];

/** The bookmarked documents; the same array while nothing changes. */
export function bookmarks(): readonly string[] {
  const current = stored();
  if (current.length !== paths.length || current.some((path, i) => path !== paths[i]))
    paths = current;
  return paths;
}

/** Hear of changes made here and in other windows. */
export function subscribeToBookmarks(listener: () => void): () => void {
  window.addEventListener("storage", listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changed, listener);
  };
}

/** Throws if the browser storage is full. */
export function addBookmark(path: string) {
  localStorage.setItem(prefix + path, "1");
  window.dispatchEvent(new Event(changed));
}

export function removeBookmark(path: string) {
  localStorage.removeItem(prefix + path);
  window.dispatchEvent(new Event(changed));
}

/** A document or folder was renamed: bookmarks at or under `from` follow it to `to`. */
export function renameBookmarks(from: string, to: string) {
  for (const path of stored()) {
    const renamed = rebasePath(path, from, to);
    if (renamed === path) continue;
    removeBookmark(path);
    addBookmark(renamed);
  }
}
