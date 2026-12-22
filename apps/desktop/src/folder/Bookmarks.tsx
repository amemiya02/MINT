import { useState, useSyncExternalStore } from "react";
import { useT } from "../i18n/index.ts";
import { baseName, parentPath } from "../paths.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { IconButton } from "../ui/IconButton.tsx";
import { Pane, PaneBody } from "../ui/Pane.tsx";
import { addBookmark, bookmarks, removeBookmark, subscribeToBookmarks } from "./bookmark-store.ts";

export function Bookmarks({
  activePath,
  onOpen,
}: {
  activePath: string | null;
  onOpen: (path: string) => void;
}) {
  const t = useT();
  const paths = useSyncExternalStore(subscribeToBookmarks, bookmarks);
  const [error, setError] = useState(false);

  function add(path: string) {
    try {
      addBookmark(path);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <Pane title={t("bookmarks.label")}>
      <PaneBody>
        <Button
          disabled={!activePath || paths.includes(activePath)}
          onClick={() => activePath && add(activePath)}
        >
          <Icon name="plus" size={14} />
          {t("bookmarks.add")}
        </Button>
        {error && <ErrorNotice message="bookmarks.saveError" />}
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
              <IconButton
                label={t("bookmarks.remove", { path })}
                className="size-6"
                onClick={() => removeBookmark(path)}
              >
                <Icon name="close" size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      </PaneBody>
    </Pane>
  );
}
