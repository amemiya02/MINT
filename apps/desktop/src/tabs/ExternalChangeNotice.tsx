import { useId, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Button } from "../ui/controls.tsx";
import { Notice } from "../ui/Notice.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { useTabStore } from "./context.ts";
import { DocumentDiff } from "./DocumentDiff.tsx";
import { tabName } from "./tab-name.ts";
import type { Tab } from "./tab-store.ts";

/** Tells the user that another program changed, deleted or moved the tab's document. */
export function ExternalChangeNotice({ tab }: { readonly tab: Tab }) {
  const t = useT();
  const store = useTabStore();
  const [comparing, setComparing] = useState(false);
  const { external } = tab;
  if (!external) return null;
  const name = tabName(t, tab);

  return (
    <>
      {external.kind === "conflict" ? (
        <Notice
          tone="warning"
          actions={[
            { label: t("external.keepMine"), run: () => store.resolveConflict(tab.id, "keepMine") },
            { label: t("external.loadDisk"), run: () => store.resolveConflict(tab.id, "loadDisk") },
            { label: t("external.compare"), run: () => setComparing(true) },
          ]}
        >
          {t("external.conflict", { name })}
        </Notice>
      ) : (
        <Notice
          tone="warning"
          actions={[{ label: t("external.save"), run: () => void store.save(tab.id) }]}
          onDismiss={() => store.dismissExternal(tab.id)}
        >
          {t("external.missing", { name })}
        </Notice>
      )}
      {comparing && external.kind === "conflict" && (
        <CompareDialog
          name={name}
          local={store.getText(tab.id) ?? ""}
          disk={external.diskText}
          onChoose={(choice) => store.resolveConflict(tab.id, choice)}
          onClose={() => setComparing(false)}
        />
      )}
    </>
  );
}

interface CompareDialogProps {
  readonly name: string;
  readonly local: string;
  readonly disk: string;
  readonly onChoose: (choice: "keepMine" | "loadDisk") => void;
  readonly onClose: () => void;
}

/** Line-by-line differences between the tab's text (removed) and the disk (added). */
function CompareDialog({ name, local, disk, onChoose, onClose }: CompareDialogProps) {
  const t = useT();
  const { close, props: dialogProps } = useModalDialog(onClose);
  const titleId = useId();

  const choose = (choice: "keepMine" | "loadDisk") => {
    close();
    onChoose(choice);
  };

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      className="mint-dialog m-auto max-h-[80vh] w-[min(48rem,calc(100%-2rem))] flex-col p-0 open:flex"
    >
      <div className="border-b border-(--mint-line) px-5 py-3">
        <h2 id={titleId} className="mint-dialog-title">
          {t("external.compare.title")}
        </h2>
        <p className="mint-hint">{t("external.compare.legend", { name })}</p>
      </div>
      <DocumentDiff before={local} after={disk} />
      <div className="flex justify-end gap-2 border-t border-(--mint-line) px-5 py-3">
        <Button className="mint-btn-ghost" onClick={close}>
          {t("external.compare.close")}
        </Button>
        <Button onClick={() => choose("keepMine")}>{t("external.keepMine")}</Button>
        <Button onClick={() => choose("loadDisk")}>{t("external.loadDisk")}</Button>
      </div>
    </dialog>
  );
}
