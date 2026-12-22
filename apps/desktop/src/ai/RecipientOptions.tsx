import { useT } from "../i18n/index.ts";
import {
  type WritingRecipient,
  writingRecipientChoice,
  writingRecipientLabel,
} from "./writing-recipients.ts";

export function RecipientOptions({
  recipients,
  missing,
}: {
  readonly recipients: readonly WritingRecipient[];
  /** No connection is chosen: why the field is empty. */
  readonly missing?: false | { readonly loading: boolean; readonly unavailable: boolean };
}) {
  const t = useT();
  return (
    <>
      {missing && (
        <option value="">
          {t(
            missing.loading
              ? "writing.loading"
              : missing.unavailable
                ? "settings.modelUnavailable"
                : "writing.chooseRecipient",
          )}
        </option>
      )}
      {recipients.map((recipient) => (
        <option key={recipient.id} value={recipient.id} title={writingRecipientLabel(t, recipient)}>
          {writingRecipientChoice(t, recipient, recipients)}
        </option>
      ))}
    </>
  );
}
