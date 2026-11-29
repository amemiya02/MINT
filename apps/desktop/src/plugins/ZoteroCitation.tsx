import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { Platform, ZoteroPage } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { canCite } from "./host.ts";

interface Props {
  id: string;
  platform: Platform;
  granted: boolean;
  insert(text: string): boolean;
}

export function ZoteroCitation(props: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex border-t border-(--mint-line) px-3 py-1">
        <button
          className="mint-btn mint-btn-sm mint-btn-ghost"
          type="button"
          onClick={() => setOpen(true)}
        >
          <Icon name="book" size={14} />
          {t("zotero.insert")}
        </button>
      </div>
      {open && <Picker {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function Picker({ id, platform, granted, insert, onClose }: Props & { onClose(): void }) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [start, setStart] = useState(0);
  const [page, setPage] = useState<ZoteroPage | null>(null);
  const [error, setError] = useState<
    "zotero.unavailable" | "zotero.denied" | "zotero.noDraft" | null
  >(null);
  useEffect(() => {
    let current = true;
    setPage(null);
    setError(null);
    if (granted && canCite(id)) {
      void platform.listZoteroItems(start).then(
        (result) => {
          if (current && canCite(id)) setPage(result);
        },
        () => {
          if (current) setError("zotero.unavailable");
        },
      );
    }
    return () => {
      current = false;
    };
  }, [id, platform, granted, start]);
  const failure = granted ? error : "zotero.denied";
  return (
    <dialog
      {...props}
      aria-label={t("zotero.insert")}
      className="mint-dialog mint-scroll m-auto max-h-[75vh] w-[min(32rem,calc(100%-2rem))] overflow-auto p-5"
    >
      <h2 className="mint-dialog-title mb-3">{t("zotero.insert")}</h2>
      {failure ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t(failure)}
        </p>
      ) : !page ? (
        <p className="mint-working">{t("zotero.loading")}</p>
      ) : (
        <>
          {page.items.length === 0 && <p className="mint-hint">{t("zotero.empty")}</p>}
          <ul className="-mx-2 flex flex-col gap-0.5">
            {page.items.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  className="mint-list-item"
                  onClick={() => {
                    if (!canCite(id)) {
                      setError("zotero.denied");
                      return;
                    }
                    const title = item.title.replace(/[\\[\]*_`<>~]/g, "\\$&");
                    if (insert(`[${title}](zotero://select/library/items/${item.key})`)) close();
                    else setError("zotero.noDraft");
                  }}
                >
                  <Icon name="book" size={14} className="shrink-0 text-(--mint-muted)" />
                  <span className="min-w-0 break-words">{item.title}</span>
                </button>
              </li>
            ))}
          </ul>
          {start > 0 && (
            <button
              className="mint-btn mint-btn-sm mt-3 me-2"
              type="button"
              onClick={() => setStart(start - 50)}
            >
              {t("zotero.previous")}
            </button>
          )}
          {page.next && (
            <button
              className="mint-btn mint-btn-sm mt-3"
              type="button"
              onClick={() => setStart(start + 50)}
            >
              {t("zotero.more")}
            </button>
          )}
        </>
      )}
      <div className="mt-4 flex justify-end">
        <button className="mint-btn" type="button" onClick={close}>
          {t("settings.close")}
        </button>
      </div>
    </dialog>
  );
}
