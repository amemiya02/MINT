import { useT } from "../../i18n/index.ts";
import { Checkbox, CloseButton } from "../../ui/controls.tsx";
import { useModalDialog } from "../../window/useModalDialog.ts";
import { useStore } from "../observable.ts";
import type { Turn } from "../session/suggestion-ledger.ts";
import { useSession } from "./session-context.ts";
import { TurnContent, type TurnContentProps } from "./TurnContent.tsx";

/** Two replies to the same message, side by side. */
export function WritingComparison({
  original,
  alternative,
  onClose,
  ...content
}: Omit<TurnContentProps, "turn" | "index" | "comparing"> & {
  readonly original: Turn;
  readonly alternative: Turn;
  readonly onClose: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const showSource = useStore(session, (state) => state.showSource);
  const { props, close } = useModalDialog(onClose);
  return (
    <dialog
      {...props}
      onKeyDown={(event) => event.stopPropagation()}
      aria-label={t("writing.compare.title")}
      className="mint-dialog mint-scroll m-auto max-h-[90vh] animate-none w-[min(68rem,calc(100%-2rem))] overflow-auto p-4 text-[13px]"
    >
      <header className="mb-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="mint-dialog-title">{t("writing.compare.title")}</h2>
          <CloseButton onClick={close} />
        </div>
        <p className="w-fit max-w-full rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-2.5 py-1.5 whitespace-pre-wrap wrap-anywhere">
          {original.instruction}
        </p>
        <Checkbox
          className="mint-hint"
          checked={showSource}
          onChange={session.setShowSource}
          label={t("writing.edit.source")}
        />
      </header>
      <div className="grid gap-3 md:grid-cols-2">
        {([original, alternative] as const).map((turn) => {
          const title = t(
            turn === original ? "writing.compare.original" : "writing.compare.alternative",
          );
          return (
            <section
              key={turn.id}
              aria-label={title}
              className="mint-card mint-scroll space-y-2 md:max-h-[65vh] md:overflow-auto"
            >
              <h3 className="text-[13px] font-semibold">{title}</h3>
              <p className="mint-hint">{turn.recipient}</p>
              <TurnContent
                {...content}
                turn={turn}
                index={session.ledger.turns.indexOf(turn)}
                comparing
              />
            </section>
          );
        })}
      </div>
    </dialog>
  );
}
