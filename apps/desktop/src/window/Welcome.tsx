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
    <div className="mint-scroll flex h-full w-full overflow-y-auto">
      <div className="mx-auto my-auto flex w-full max-w-2xl flex-col gap-6 px-8 py-12">
        <header className="flex flex-col gap-3">
          <div
            aria-hidden="true"
            className="flex size-10 items-center justify-center rounded-(--mint-radius-m) border border-(--mint-line) bg-(--mint-accent-soft) text-(--mint-accent)"
          >
            <svg
              aria-hidden="true"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
              <polyline points="14 2 14 8 20 8" />
              <path d="M8 15.5l2-3.5 2 2.5 2-2.5 2 3.5" />
            </svg>
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em] text-(--mint-heading-fg)">
              {t("welcome.title")}
            </h1>
            <p className="max-w-[54ch] text-[13.5px] leading-relaxed text-(--mint-muted)">
              {t("welcome.body")}
            </p>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={props.onNewDocument}
            className="mint-btn mint-btn-primary h-auto min-h-12 justify-start gap-3 rounded-(--mint-radius-m) px-4 py-3 text-[13.5px]"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-(--mint-radius-s) bg-[rgb(255_255_255/14%)]"
            >
              <Icon name="pen" size={15} />
            </span>
            <span className="truncate font-medium">{t("welcome.write")}</span>
          </button>
          <button
            type="button"
            onClick={props.onDraft}
            className="mint-btn h-auto min-h-12 justify-start gap-3 rounded-(--mint-radius-m) bg-(--mint-surface) px-4 py-3 text-[13.5px]"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-(--mint-radius-s) bg-(--mint-accent-soft) text-(--mint-accent)"
            >
              <Icon name="textCursor" size={15} />
            </span>
            <span className="truncate font-medium">{t("command.file.draftWithAi")}</span>
          </button>
          <button
            type="button"
            onClick={props.onPickDocument}
            className="mint-btn h-auto min-h-12 justify-start gap-3 rounded-(--mint-radius-m) bg-(--mint-surface) px-4 py-3 text-[13.5px]"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-(--mint-radius-s) bg-(--mint-hover) text-(--mint-muted)"
            >
              <Icon name="file" size={15} />
            </span>
            <span className="truncate font-medium">{t("welcome.open")}</span>
          </button>
          <button
            type="button"
            onClick={props.onPickFolder}
            className="mint-btn h-auto min-h-12 justify-start gap-3 rounded-(--mint-radius-m) bg-(--mint-surface) px-4 py-3 text-[13.5px]"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-(--mint-radius-s) bg-(--mint-hover) text-(--mint-muted)"
            >
              <Icon name="folder" size={15} />
            </span>
            <span className="truncate font-medium">{t("welcome.openFolder")}</span>
          </button>
        </div>

        {entries.length > 0 && (
          <section
            aria-labelledby="recent-heading"
            className="mt-2 flex w-full flex-col gap-2 text-left"
          >
            <h2 id="recent-heading" className="mint-group-title">
              {t("welcome.recent")}
            </h2>
            <ul className="overflow-hidden rounded-(--mint-radius-m) border border-(--mint-line) bg-(--mint-surface) p-1">
              {entries.map((entry) => (
                <li key={`${entry.folder}:${entry.path}`}>
                  <button
                    type="button"
                    onClick={() => entry.open(entry.path)}
                    className="flex min-h-9 w-full items-center gap-2.5 rounded-(--mint-radius-s) px-2.5 text-left text-[13px] transition-colors duration-100 hover:bg-(--mint-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--mint-accent)"
                  >
                    <Icon
                      name={entry.folder ? "folder" : "file"}
                      size={14}
                      className={`shrink-0 ${entry.folder ? "text-(--mint-accent)" : "text-(--mint-muted)"}`}
                    />
                    <span className={`shrink-0 ${entry.folder ? "font-medium" : ""}`}>
                      {baseName(entry.path)}
                      {entry.folder ? "/" : ""}
                    </span>
                    <span className="ml-auto truncate text-xs text-(--mint-muted)">
                      {entry.path}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
