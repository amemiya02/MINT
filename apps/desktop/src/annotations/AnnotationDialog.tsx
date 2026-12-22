import type { Annotation, AnnotationTarget } from "@mint/editor";
import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { Button, TextArea } from "../ui/controls.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";

export function AnnotationDialog({
  target,
  onClose,
  onSave,
}: {
  readonly target: AnnotationTarget;
  readonly onClose: () => void;
  readonly onSave: (note: string) => void;
}) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [note, setNote] = useState("");
  return (
    <dialog
      {...props}
      aria-label={t("command.edit.addAnnotation")}
      className="mint-dialog mint-scroll m-auto max-h-[85vh] w-[min(30rem,95vw)] overflow-auto p-5 text-[13px]"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!note.trim()) return;
          onSave(note.trim());
          close();
        }}
      >
        <h2 className="mint-dialog-title">{t("command.edit.addAnnotation")}</h2>
        <Excerpt target={target} />
        <TextArea
          label={t("annotations.note")}
          autoFocus
          rows={4}
          value={note}
          onChange={setNote}
        />
        <div className="flex justify-end gap-2">
          <Button className="mint-btn-ghost" onClick={close}>
            {t("annotations.cancel")}
          </Button>
          <Button type="submit" disabled={!note.trim()} className="mint-btn-primary">
            {t("annotations.save")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

/** What an annotation is about. */
export function Excerpt({ target }: { readonly target: Pick<Annotation, "kind" | "excerpt"> }) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-1">
      <span className="mint-hint block">{t(`annotations.kind.${target.kind}`)}</span>
      <blockquote className="mint-scroll max-h-28 overflow-auto border-s-2 border-(--mint-accent) ps-2.5 text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {target.excerpt || t("annotations.emptyCell")}
      </blockquote>
    </div>
  );
}
