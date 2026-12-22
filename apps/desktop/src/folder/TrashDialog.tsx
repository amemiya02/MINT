import { useT } from "../i18n/index.ts";
import type { DirectoryEntry } from "../platform/platform.ts";
import { Button } from "../ui/controls.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";

/** Confirms moving a file or a whole folder to the system trash. */
export function TrashDialog({
  entry,
  onConfirm,
  onClose,
}: {
  readonly entry: DirectoryEntry;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const { name } = entry;
  return (
    <dialog
      {...props}
      aria-label={t("trash.title", { name })}
      className="mint-dialog m-auto w-[min(26rem,90vw)] space-y-3 p-5 text-[13px]"
    >
      <h2 className="mint-dialog-title break-words">{t("trash.title", { name })}</h2>
      <p className="leading-relaxed">
        {t(entry.kind === "directory" ? "trash.folder" : "trash.file")}
      </p>
      <div className="flex justify-end gap-2 pt-1">
        <Button onClick={close}>{t("unsaved.cancel")}</Button>
        <Button
          className="mint-btn-primary"
          onClick={() => {
            close();
            onConfirm();
          }}
        >
          {t("tree.trash")}
        </Button>
      </div>
    </dialog>
  );
}
