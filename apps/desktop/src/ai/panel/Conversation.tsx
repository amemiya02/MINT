import { useState } from "react";
import { useT } from "../../i18n/index.ts";
import { Button } from "../../ui/controls.tsx";
import { useStore } from "../observable.ts";
import type { Turn } from "../session/suggestion-ledger.ts";
import { isBusy } from "../session/writing-session.ts";
import { AppliedWritingPreferences } from "../WritingPreferences.tsx";
import { CompareReplies, comparableRecipients } from "./CompareReplies.tsx";
import { ArrivingReply, SendingControls } from "./SendingAttempt.tsx";
import { quotedText, SentContext } from "./SentMaterial.tsx";
import { useSession } from "./session-context.ts";
import { TurnContent, type TurnContentProps } from "./TurnContent.tsx";
import { WritingComparison } from "./WritingComparison.tsx";

const quiet = "mint-btn-ghost mint-btn-sm";
const authorBubble =
  "ms-auto w-fit max-w-[92%] rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-2.5 wrap-anywhere";

/** The turn the author is asking another connection about, or whose second reply is open. */
export type Comparing = { readonly ask?: string; readonly show?: string } | null;

/** The turns of a task and the reply being received. */
export function Conversation({
  latestOnly,
  folderPaths,
  comparing,
  onComparing,
  onSaveSkill,
  ...content
}: Omit<TurnContentProps, "turn" | "index" | "comparing"> & {
  /** Beside the text there is room for one reply; the sidebar shows them all. */
  readonly latestOnly: boolean;
  readonly folderPaths?: readonly string[];
  readonly comparing: Comparing;
  readonly onComparing: (comparing: Comparing) => void;
  readonly onSaveSkill?: (turn: Turn) => void;
}) {
  const t = useT();
  const { session, connections } = useSession();
  const sending = useStore(session, (state) => state.sending);
  const busy = useStore(session, isBusy);
  const turns = useStore(session.ledger, (state) => state.turns);
  const alternate = turns.find(({ id }) => !!id && id === comparing?.show);
  const original = turns.find(({ id }) => !!id && id === alternate?.alternativeTo);

  return (
    <>
      <div aria-live="polite" className="space-y-4 empty:contents">
        {turns.map((turn, index) => {
          if (latestOnly && index < turns.length - 1) return null;
          const complete = (turn.status ?? "complete") === "complete";
          const others = comparableRecipients(turn, connections.recipients);
          const asking = !!comparing?.ask && comparing.ask === turn.id;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: Turns are only ever added at the end.
            <article key={index} className="space-y-1.5">
              {!latestOnly && <AuthorMessage turn={turn} />}
              <TurnContent {...content} turn={turn} index={index} />
              {others.length > 0 && (
                <Button
                  className={quiet}
                  disabled={busy}
                  aria-expanded={asking}
                  onClick={() => {
                    onComparing(asking ? null : { ask: turn.id });
                    // The comparison needs the room of the sidebar.
                    if (latestOnly) content.onCompare();
                  }}
                >
                  {t("writing.compare.retry")}
                </Button>
              )}
              {others.length > 0 && asking && !latestOnly && (
                <CompareReplies
                  turn={turn}
                  recipients={others}
                  folderPaths={folderPaths}
                  onSent={() => onComparing(null)}
                />
              )}
              {onSaveSkill &&
                complete &&
                (turn.reply || turn.suggestions?.length || turn.folderChanges?.length) && (
                  <Button className={quiet} disabled={busy} onClick={() => onSaveSkill(turn)}>
                    {t("writing.skill.saveAs")}
                  </Button>
                )}
              {turn.alternativeTo && turn.id && complete && (
                <Button
                  icon="columns"
                  className="mint-btn-sm"
                  onClick={() => onComparing({ show: turn.id })}
                >
                  {t("writing.compare.open")}
                </Button>
              )}
            </article>
          );
        })}
        {sending && !latestOnly && !sending.task.rewrite && (
          <p className={`py-1.5 ${authorBubble}`}>
            {sending.task.authorInstruction ?? sending.task.request.instruction}
          </p>
        )}
        {sending && <ArrivingReply />}
      </div>
      {sending && <SendingControls sending={sending} />}
      {original && alternate && (
        <WritingComparison
          {...content}
          original={original}
          alternative={alternate}
          onClose={() => onComparing(null)}
        />
      )}
    </>
  );
}

/** What the author sent. The recipient, material and preferences open with it. */
function AuthorMessage({ turn }: { readonly turn: Turn }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={`mint-disclosure py-0.5 [&>summary]:font-normal [&>summary]:text-(--mint-fg) [&>summary]:text-[13px] ${authorBubble}`}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{turn.instruction}</summary>
      {open && (
        <div className="space-y-1.5 pb-1">
          <p className="mint-hint">{turn.recipient}</p>
          {turn.material !== undefined && (
            <pre className={`mint-hint max-h-24 ${quotedText}`}>{turn.material}</pre>
          )}
          <SentContext request={{ taskContext: turn.context }} searchFolder={turn.searchFolder} />
          {turn.preferences && <AppliedWritingPreferences preferences={turn.preferences} />}
        </div>
      )}
    </details>
  );
}
