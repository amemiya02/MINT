import { useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { ZoteroItem } from "../platform/platform.ts";
import { isComposing } from "../ui/composing.ts";
import { Button, ErrorNotice, TextField, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { useZoteroLibrary, ZoteroPager, type ZoteroSearch } from "./useZoteroLibrary.tsx";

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
  add,
}: {
  readonly add: (name: string, text: string) => boolean;
}) {
  const t = useT();
  const [access, setAccess] = useState<"closed" | "prompt" | "allowed">("closed");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<ZoteroSearch | null>(null);
  const { page, loading, failed } = useZoteroLibrary(search);
  const trigger = useRef<HTMLButtonElement>(null);

  function find() {
    setSearch({ query: query.trim(), start: 0 });
  }

  function close() {
    setSearch(null);
    setAccess("closed");
    setQuery("");
    trigger.current?.focus();
  }

  return (
    <fieldset
      aria-label={t("materials.zotero.add")}
      className="min-w-0 space-y-2 has-[[aria-expanded=true]]:basis-full"
      onKeyDown={(event) => {
        if (event.key === "Escape" && access !== "closed" && !isComposing(event)) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <Button
        ref={trigger}
        icon="book"
        className="mint-btn-sm"
        aria-expanded={access !== "closed"}
        onClick={() => (access === "closed" ? setAccess("prompt") : close())}
      >
        {t("materials.zotero.add")}
      </Button>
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
            <Button
              className="mint-btn-primary mint-btn-sm"
              onClick={() => {
                setAccess("allowed");
                find();
              }}
            >
              {t("materials.allowOnce")}
            </Button>
            <Button className="mint-btn-sm" onClick={close}>
              {t("plugin.deny")}
            </Button>
          </div>
        </fieldset>
      )}
      {access === "allowed" && (
        <fieldset
          aria-label={t("materials.zotero.tool")}
          className="min-w-0 space-y-2 border-t border-(--mint-line) pt-2"
        >
          <div className="flex flex-wrap items-end gap-2">
            <TextField
              label={t("materials.zotero.search")}
              className="flex-1 basis-40"
              type="search"
              value={query}
              maxLength={200}
              onChange={setQuery}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || isComposing(event)) return;
                event.preventDefault();
                if (!loading) find();
              }}
            />
            <Button icon="search" disabled={loading} onClick={find}>
              {t("materials.zotero.searchButton")}
            </Button>
            <Button className="mint-btn-ghost" onClick={close}>
              {t("settings.close")}
            </Button>
          </div>
          {loading && <Working message="zotero.loading" />}
          {failed && <ErrorNotice message="zotero.unavailable" />}
          {search && page && (
            <>
              {page.items.length === 0 && (
                <p role="status" className="mint-hint">
                  {t("zotero.empty")}
                </p>
              )}
              <ul className="mint-scroll max-h-44 space-y-1 overflow-auto">
                {page.items.map((item) => (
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
              <ZoteroPager
                start={search.start}
                hasNext={page.next}
                onNavigate={(start) => setSearch({ ...search, start })}
              />
            </>
          )}
        </fieldset>
      )}
    </fieldset>
  );
}
