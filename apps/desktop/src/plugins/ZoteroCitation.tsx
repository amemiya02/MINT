import { useState } from "react";
import { useZoteroLibrary, ZoteroPager } from "../ai/useZoteroLibrary.tsx";
import { useT } from "../i18n/index.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { canCite } from "./host.ts";

interface Props {
  id: string;
  granted: boolean;
  insert(text: string): boolean;
}

export function ZoteroCitation(props: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="mint-statusbar-btn mint-statusbar-icon"
        type="button"
        title={t("zotero.insert")}
        onClick={() => setOpen(true)}
      >
        <Icon name="book" size={14} />
        <span className="sr-only">{t("zotero.insert")}</span>
      </button>
      {open && <Picker {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function Picker({ id, granted, insert, onClose }: Props & { onClose(): void }) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [search, setSearch] = useState({ query: "", start: 0 });
  const allowed = granted && canCite(id);
  const { page, failed } = useZoteroLibrary(allowed ? search : null);
  const [actionError, setActionError] = useState<"zotero.denied" | "zotero.noDraft" | null>(null);
  const failure = !allowed
    ? "zotero.denied"
    : (actionError ?? (failed ? "zotero.unavailable" : null));
  return (
    <dialog
      {...props}
      aria-label={t("zotero.insert")}
      className="mint-dialog mint-scroll m-auto max-h-[75vh] w-[min(32rem,calc(100%-2rem))] overflow-auto p-5"
    >
      <h2 className="mint-dialog-title mb-3">{t("zotero.insert")}</h2>
      {failure ? (
        <ErrorNotice message={failure} />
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
                      setActionError("zotero.denied");
                      return;
                    }
                    const title = item.title.replace(/[\\[\]*_`<>~]/g, "\\$&");
                    if (insert(`[${title}](zotero://select/library/items/${item.key})`)) close();
                    else setActionError("zotero.noDraft");
                  }}
                >
                  <Icon name="book" size={14} className="shrink-0 text-(--mint-muted)" />
                  <span className="min-w-0 break-words">{item.title}</span>
                </button>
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
      <div className="mt-4 flex justify-end">
        <Button onClick={close}>{t("settings.close")}</Button>
      </div>
    </dialog>
  );
}
