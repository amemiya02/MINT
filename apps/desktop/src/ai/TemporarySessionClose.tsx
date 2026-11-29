import { useId } from "react";
import { useT } from "../i18n/index.ts";
import { useModalDialog } from "../window/useModalDialog.ts";

export function TemporarySessionClose({
  busy,
  closing,
  failed,
  onCancel,
  onReview,
  onConfirm,
}: {
  readonly busy: boolean;
  readonly closing: boolean;
  readonly failed: boolean;
  readonly onCancel: () => void;
  readonly onReview?: () => void;
  readonly onConfirm: () => void;
}) {
  const t = useT();
  const { props, close } = useModalDialog(onCancel);
  const description = useId();
  return (
    <dialog
      {...props}
      onCancel={(event) => {
        if (closing) event.preventDefault();
        else props.onCancel(event);
      }}
      aria-label={t("writing.temporary.close")}
      aria-describedby={description}
      className="mint-dialog mint-scroll m-auto max-h-[85vh] w-[min(26rem,90vw)] space-y-3 overflow-auto p-5 text-[13px]"
    >
      <h2 className="mint-dialog-title">{t("writing.temporary.close")}</h2>
      <p id={description} className="leading-relaxed">
        {t("writing.temporary.closePrompt")}
      </p>
      {busy && <p className="mint-notice mint-notice-warn">{t("writing.temporary.wait")}</p>}
      {failed && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("writing.temporary.cleanupFailed")}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" className="mint-btn" disabled={closing} onClick={close}>
          {t("unsaved.cancel")}
        </button>
        {onReview && (
          <button type="button" className="mint-btn" disabled={closing} onClick={onReview}>
            {t("writing.viewChanges")}
          </button>
        )}
        <button
          type="button"
          className="mint-btn mint-btn-primary"
          disabled={busy || closing}
          onClick={onConfirm}
        >
          {t("writing.temporary.close")}
        </button>
      </div>
    </dialog>
  );
}
