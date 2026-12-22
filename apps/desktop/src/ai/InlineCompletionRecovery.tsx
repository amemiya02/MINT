import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { CompletionFailure } from "./inline-completion.ts";
import { RecipientOptions } from "./RecipientOptions.tsx";
import { writingRecipientLabel } from "./writing-recipients.ts";

/** Offers another connection when the local model for completions is not running. */
export function InlineCompletionRecovery({
  failure,
  dismiss,
}: {
  readonly failure: CompletionFailure;
  readonly dismiss: () => void;
}) {
  const t = useT();
  const [selected, setSelected] = useState("");
  const alternate = failure.alternatives.find(({ id }) => id === selected);
  return (
    <section
      aria-label={t("settings.inlineCompletion")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-(--mint-line) bg-(--mint-surface) px-4 py-1 text-[13px]"
    >
      <p role="status" className="flex min-w-0 flex-1 basis-64 items-start gap-1.5 wrap-anywhere">
        <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-(--mint-notice-fg)" />
        <span>
          {t("writing.localOffline")} {writingRecipientLabel(t, failure.recipient)}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {failure.alternatives.length > 0 && (
          <>
            <label className="mint-label flex min-w-0 items-center gap-1.5">
              {t("writing.task.retryConnection")}
              <select
                className="mint-field min-h-6 border-(--mint-line) bg-(--mint-bg) py-0 text-xs"
                value={selected}
                onChange={(event) => setSelected(event.currentTarget.value)}
              >
                <option value="">{t("writing.chooseRecipient")}</option>
                <RecipientOptions recipients={failure.alternatives} />
              </select>
            </label>
            <Button
              className="mint-btn-primary mint-btn-sm"
              disabled={!alternate}
              onClick={() => alternate && failure.retry(alternate)}
            >
              {t("writing.task.retryOther")}
            </Button>
          </>
        )}
        <button type="button" className="mint-icon-btn size-6" onClick={dismiss}>
          <Icon name="close" size={14} />
          <span className="sr-only">{t("settings.close")}</span>
        </button>
      </div>
      {alternate && (
        <p className="mint-hint basis-full">
          {t("settings.modelRecipient", { address: writingRecipientLabel(t, alternate) })}
        </p>
      )}
    </section>
  );
}
