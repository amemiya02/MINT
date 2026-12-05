import type { RecentList } from "../folder/recent.ts";
import { useT } from "../i18n/index.ts";
import { baseName } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";

/** What a window without documents shows: open buttons and the recently opened list. */
export function Welcome(props: {
  readonly recent: RecentList;
  readonly onNewDocument: () => void;
  readonly onDraft: () => void;
  readonly onPickDocument: () => void;
  readonly onPickFolder: () => void;
  readonly onOpenDocument: (path: string) => void;
  readonly onOpenFolder: (path: string) => void;
}) {
  const t = useT();
  const { recent } = props;
  const entries = [
    ...recent.folders.map((path) => ({ path, open: props.onOpenFolder, folder: true })),
    ...recent.documents.map((path) => ({ path, open: props.onOpenDocument, folder: false })),
  ];
  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col justify-center gap-2 px-6">
      <h1 className="text-xl font-semibold tracking-tight">{t("welcome.title")}</h1>
      <p className="text-[13px] text-(--mint-muted)">{t("welcome.body")}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={props.onNewDocument}
          className="mint-btn mint-btn-primary min-h-8 px-3.5 text-[13px]"
        >
          <Icon name="pen" size={14} />
          {t("welcome.write")}
        </button>
        <button
          type="button"
          onClick={props.onDraft}
          className="mint-btn min-h-8 px-3.5 text-[13px]"
        >
          <Icon name="textCursor" size={14} />
          {t("command.file.draftWithAi")}
        </button>
        <button
          type="button"
          onClick={props.onPickDocument}
          className="mint-btn min-h-8 px-3.5 text-[13px]"
        >
          <Icon name="file" size={14} />
          {t("welcome.open")}
        </button>
        <button
          type="button"
          onClick={props.onPickFolder}
          className="mint-btn min-h-8 px-3.5 text-[13px]"
        >
          <Icon name="folder" size={14} />
          {t("welcome.openFolder")}
        </button>
      </div>
      {entries.length > 0 && (
        <section aria-labelledby="recent-heading" className="mt-8 w-full text-left">
          <h2 id="recent-heading" className="mint-group-title mb-1.5">
            {t("welcome.recent")}
          </h2>
          <ul className="-mx-2">
            {entries.map((entry) => (
              <li key={`${entry.folder}:${entry.path}`}>
                <button
                  type="button"
                  onClick={() => entry.open(entry.path)}
                  className="flex min-h-8 w-full items-center gap-2 rounded-(--mint-radius-s) px-2 text-left text-[13px] hover:bg-(--mint-hover) focus-visible:outline-2 focus-visible:outline-(--mint-accent)"
                >
                  <Icon
                    name={entry.folder ? "folder" : "file"}
                    size={14}
                    className="shrink-0 text-(--mint-muted)"
                  />
                  <span className={`shrink-0 ${entry.folder ? "font-medium" : ""}`}>
                    {baseName(entry.path)}
                    {entry.folder ? "/" : ""}
                  </span>
                  <span className="truncate text-xs text-(--mint-muted)">{entry.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
