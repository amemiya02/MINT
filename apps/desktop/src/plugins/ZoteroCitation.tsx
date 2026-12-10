import { useEffect, useState } from "react";
import { useZoteroLibrary, ZoteroPager } from "../ai/useZoteroLibrary.tsx";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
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

function Picker({ id, platform, granted, insert, onClose }: Props & { onClose(): void }) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [start, setStart] = useState(0);
  const { results, failed, load, reset } = useZoteroLibrary(platform);
  const [actionError, setActionError] = useState<"zotero.denied" | "zotero.noDraft" | null>(null);
  useEffect(() => {
    setActionError(null);
    if (granted && canCite(id)) void load("", start, () => canCite(id));
    else reset();
    return reset;
  }, [id, granted, start, load, reset]);
  const failure = !granted
    ? "zotero.denied"
    : (actionError ?? (failed ? "zotero.unavailable" : null));
  const page = results?.page ?? null;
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
          <ZoteroPager start={start} hasNext={page.next} onNavigate={setStart} variant="outline" />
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
