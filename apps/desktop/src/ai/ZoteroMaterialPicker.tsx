import { useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { Platform, ZoteroItem, ZoteroPage } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";

const pageSize = 50;

function bibliography(item: ZoteroItem, t: ReturnType<typeof useT>): string {
  return [
    t("materials.zotero.title", { value: item.title }),
    item.creators?.length && t("materials.zotero.creators", { value: item.creators.join(", ") }),
    item.date && t("materials.zotero.date", { value: item.date }),
    item.publication && t("materials.zotero.publication", { value: item.publication }),
    item.doi && t("materials.zotero.doi", { value: item.doi }),
    t("materials.zotero.link", { value: `zotero://select/library/items/${item.key}` }),
  ]
    .filter(Boolean)
    .join("\n");
}

export function ZoteroMaterialPicker({
  platform,
  add,
}: {
  readonly platform: Platform;
  readonly add: (name: string, text: string) => boolean;
}) {
  const t = useT();
  const [access, setAccess] = useState<"closed" | "prompt" | "allowed">("closed");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<{ page: ZoteroPage; query: string; start: number }>();
  const readId = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    readId.current++;
    setAccess("closed");
    setQuery("");
    setResults(undefined);
    setLoading(false);
    setFailed(false);
    trigger.current?.focus();
  }

  async function read(query: string, start = 0) {
    const id = ++readId.current;
    setLoading(true);
    setFailed(false);
    setResults(undefined);
    try {
      const page = await platform.listZoteroItems(start, query || undefined);
      if (id === readId.current) setResults({ page, query, start });
    } catch {
      if (id === readId.current) setFailed(true);
    } finally {
      if (id === readId.current) setLoading(false);
    }
  }

  return (
    <fieldset
      aria-label={t("materials.zotero.add")}
      className="min-w-0 space-y-2"
      onKeyDown={(event) => {
        if (event.key === "Escape" && access !== "closed" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="mint-btn mint-btn-sm"
        aria-expanded={access !== "closed"}
        onClick={() => (access === "closed" ? setAccess("prompt") : close())}
      >
        <Icon name="book" size={14} />
        {t("materials.zotero.add")}
      </button>
      {access === "prompt" && (
        <fieldset
          aria-label={t("materials.zotero.tool")}
          className="mint-notice mint-notice-warn min-w-0 space-y-1.5"
        >
          <p role="status" className="flex items-start gap-1.5 font-medium">
            <Icon name="shield" size={14} className="mt-0.5 shrink-0" />
            {t("materials.zotero.confirm")}
          </p>
          <p>{t("materials.zotero.disclosure")}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              className="mint-btn mint-btn-primary mint-btn-sm"
              onClick={() => {
                setAccess("allowed");
                void read("");
              }}
            >
              {t("materials.allowOnce")}
            </button>
            <button type="button" className="mint-btn mint-btn-sm" onClick={close}>
              {t("plugin.deny")}
            </button>
          </div>
        </fieldset>
      )}
      {access === "allowed" && (
        <fieldset
          aria-label={t("materials.zotero.tool")}
          className="min-w-0 space-y-2 border-t border-(--mint-line) pt-2"
        >
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-0 flex-1 basis-40 gap-1">
              <span className="mint-label">{t("materials.zotero.search")}</span>
              <input
                type="search"
                className="mint-field w-full"
                value={query}
                maxLength={200}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (!loading) void read(query.trim());
                }}
              />
            </label>
            <button
              type="button"
              className="mint-btn"
              disabled={loading}
              onClick={() => void read(query.trim())}
            >
              <Icon name="search" size={14} />
              {t("materials.zotero.searchButton")}
            </button>
            <button type="button" className="mint-btn mint-btn-ghost" onClick={close}>
              {t("settings.close")}
            </button>
          </div>
          {loading && (
            <p role="status">
              <span className="mint-working">{t("zotero.loading")}</span>
            </p>
          )}
          {failed && (
            <p role="alert" className="mint-notice mint-notice-error">
              {t("zotero.unavailable")}
            </p>
          )}
          {results && (
            <>
              {results.page.items.length === 0 && (
                <p role="status" className="mint-hint">
                  {t("zotero.empty")}
                </p>
              )}
              <ul className="mint-scroll max-h-44 space-y-1 overflow-auto">
                {results.page.items.map((item) => (
                  <li key={item.key} className="wrap-anywhere">
                    <button
                      type="button"
                      className="w-full rounded-(--mint-radius-s) px-2 py-1 text-start font-medium hover:bg-(--mint-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--mint-accent)"
                      onClick={() => {
                        if (
                          add(
                            t("materials.zotero.name", { title: item.title }),
                            bibliography(item, t),
                          )
                        )
                          close();
                      }}
                    >
                      {item.title}
                    </button>
                    <p className="mint-hint px-2">
                      {[...(item.creators ?? []), item.date, item.publication, item.key]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
              {(results.start > 0 || results.page.next) && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="mint-btn mint-btn-ghost mint-btn-sm"
                    disabled={results.start === 0}
                    onClick={() => void read(results.query, results.start - pageSize)}
                  >
                    {t("zotero.previous")}
                  </button>
                  <button
                    type="button"
                    className="mint-btn mint-btn-ghost mint-btn-sm"
                    disabled={!results.page.next}
                    onClick={() => void read(results.query, results.start + pageSize)}
                  >
                    {t("zotero.more")}
                  </button>
                </div>
              )}
            </>
          )}
        </fieldset>
      )}
    </fieldset>
  );
}
