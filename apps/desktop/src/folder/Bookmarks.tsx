import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { baseName, parentPath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";

// One key per absolute path keeps additions and removals independent across windows.
const prefix = "mint.bookmark:";

function readBookmarks(): string[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();
}

export function Bookmarks({
  activePath,
  onOpen,
}: {
  activePath: string | null;
  onOpen: (path: string) => void;
}) {
  const t = useT();
  const [paths, setPaths] = useState(readBookmarks);
  const [error, setError] = useState(false);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) setPaths(readBookmarks());
    };
    window.addEventListener("storage", onStorage);
    setPaths(readBookmarks());
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function update(path: string, add: boolean) {
    try {
      if (add) localStorage.setItem(prefix + path, "1");
      else localStorage.removeItem(prefix + path);
      setPaths(readBookmarks());
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <aside
      aria-label={t("bookmarks.label")}
      className="flex h-full w-60 shrink-0 flex-col border-r border-(--mint-line) bg-(--mint-sidebar-bg) text-[13px]"
    >
      <h2 className="mint-pane-title flex h-8 shrink-0 items-center border-b border-(--mint-line) px-3">
        {t("bookmarks.label")}
      </h2>
      <div className="mint-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
        <button
          type="button"
          disabled={!activePath || paths.includes(activePath)}
          onClick={() => activePath && update(activePath, true)}
          className="mint-btn"
        >
          <Icon name="plus" size={14} />
          {t("bookmarks.add")}
        </button>
        {error && (
          <p role="alert" className="mint-notice mint-notice-error">
            {t("bookmarks.saveError")}
          </p>
        )}
        {!paths.length && <p className="mint-hint px-1">{t("bookmarks.empty")}</p>}
        <ul>
          {paths.map((path) => (
            <li key={path} className="flex items-center gap-0.5">
              <button
                type="button"
                title={path}
                aria-label={path}
                onClick={() => onOpen(path)}
                className="mint-list-item flex-1 flex-col items-start gap-0 py-1"
              >
                <span className="block break-all font-medium">{baseName(path)}</span>
                <span className="mint-hint block break-all">{parentPath(path)}</span>
              </button>
              <button
                type="button"
                aria-label={t("bookmarks.remove", { path })}
                title={t("bookmarks.remove", { path })}
                onClick={() => update(path, false)}
                className="mint-icon-btn size-6"
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
