import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import type { DocumentEdit } from "../platform/platform.ts";
import { useModalDialog } from "../window/useModalDialog.ts";
import { type MovePreview, moveEdits, selectedOption, type TargetChoices } from "./move-links.ts";

export function MoveDialog({
  preview,
  folder,
  onChoose,
  onClose,
}: {
  preview: MovePreview;
  folder: string;
  onChoose: (edits: DocumentEdit[], updateLinks: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [choices, setChoices] = useState<TargetChoices>(new Map());
  const ready = preview.documents.every(({ references }) =>
    references.every((reference) => {
      const option = selectedOption(reference, choices);
      return option && !option.unavailable;
    }),
  );
  return (
    <dialog
      {...props}
      aria-label={t("move.preview")}
      className="mint-dialog mint-scroll m-auto max-h-[85vh] w-[min(42rem,95vw)] overflow-auto p-5"
    >
      <h2 className="mint-dialog-title">{t("move.preview")}</h2>
      <ul className="my-4 space-y-3 text-[13px]">
        {preview.documents.flatMap(({ path, references }) =>
          references.map((reference) => {
            const { ref, options } = reference;
            const location = `${relativePath(folder, path)} · ${ref.line}:${ref.column}`;
            const option = selectedOption(reference, choices);
            return (
              <li key={JSON.stringify([path, ref.from])}>
                <strong className="font-medium">{location}</strong>
                <div className="mint-hint">{ref.context}</div>
                {options.length > 1 && (
                  <label className="mint-label mt-1 flex items-center gap-2">
                    {t("move.target")}
                    <select
                      aria-label={`${t("move.target")} · ${location}`}
                      className="mint-field min-w-0 flex-1"
                      value={option?.path ?? ""}
                      onChange={(event) => {
                        const path = event.currentTarget.value;
                        setChoices((previous) => new Map(previous).set(ref, path));
                      }}
                    >
                      <option value="">{t("move.chooseTarget")}</option>
                      {options.map(({ path }) => (
                        <option value={path} key={path}>
                          {relativePath(folder, path)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {option &&
                  (option.unavailable ? (
                    <p className="mint-hint text-(--mint-error-fg)">{t("move.unavailable")}</p>
                  ) : option.replacement === null ? (
                    <p className="mint-hint">{t("move.keep")}</p>
                  ) : (
                    <code className="text-xs break-all">→ {option.replacement}</code>
                  ))}
              </li>
            );
          }),
        )}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="mint-btn mint-btn-ghost" onClick={close}>
          {t("unsaved.cancel")}
        </button>
        <button
          type="button"
          className="mint-btn"
          onClick={() => onChoose([preview.moveOnly], false)}
        >
          {t("move.only")}
        </button>
        <button
          type="button"
          className="mint-btn mint-btn-primary"
          disabled={!ready}
          onClick={() => onChoose(moveEdits(preview, choices), true)}
        >
          {t("move.update")}
        </button>
      </div>
    </dialog>
  );
}
