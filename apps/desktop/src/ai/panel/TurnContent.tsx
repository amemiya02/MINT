import { useT } from "../../i18n/index.ts";
import { FolderWritingReview } from "../FolderWritingReview.tsx";
import { useStore } from "../observable.ts";
import { ProposedSelectionEdit } from "../ProposedSelectionEdit.tsx";
import { ReplyExcerpt } from "../ReplyExcerpt.tsx";
import { SourcePassageReview } from "../SourcePassageReview.tsx";
import {
  currentText,
  reviewStatus,
  type SuggestionPlace,
  type Turn,
} from "../session/suggestion-ledger.ts";
import { isBusy } from "../session/writing-session.ts";
import { WritingToolOutcome } from "../WritingTool.tsx";
import { sameRecipient, writingRecipientLabel } from "../writing-recipients.ts";
import { quotedText } from "./SentMaterial.tsx";
import { useSession } from "./session-context.ts";
import { useDraft } from "./useDraft.ts";

export interface TurnContentProps {
  readonly turn: Turn;
  readonly index: number;
  /** Show the reply next to another one: decisions leave the focus where it is. */
  readonly comparing?: boolean;
  /** Something has to be compared before it can be reverted. */
  readonly onCompare: () => void;
  readonly onRewrite: (
    turn: Turn,
    place: SuggestionPlace,
    current: string,
    prompt: string,
  ) => Promise<boolean>;
}

/** What one reply left for the author: its suggestions, file changes, sources and text. */
export function TurnContent(props: TurnContentProps) {
  const { turn, index } = props;
  const t = useT();
  const { suggestions, folderChanges } = turn;
  return (
    <>
      <WritingToolOutcome outcome={turn.toolOutcome} />
      {folderChanges && <FolderWritingReview turn={turn} index={index} changes={folderChanges} />}
      {suggestions?.length ? (
        <Suggestions {...props} />
      ) : (
        suggestions && <p className="mint-hint">{t("writing.edit.unchanged")}</p>
      )}
      {turn.partial && (
        <div className="space-y-1">
          <p className="mint-label">{t("writing.task.partial")}</p>
          <pre className={`mint-prose max-h-60 ${quotedText}`}>{turn.partial}</pre>
        </div>
      )}
      {!!turn.sourcePassages?.length && (
        <SourcePassageReview turn={turn} passages={turn.sourcePassages} />
      )}
      {turn.ignoredChanges && (
        <p role="status" className="mint-notice">
          {t("agent.taskCopyIgnored")}
        </p>
      )}
      {!!turn.reply &&
        (folderChanges ? (
          <p className="mint-prose">{turn.reply}</p>
        ) : (
          <UsableReply reply={turn.reply} collapsed={suggestions !== undefined} />
        ))}
    </>
  );
}

function UsableReply({
  reply,
  collapsed = false,
}: {
  readonly reply: string;
  readonly collapsed?: boolean;
}) {
  const t = useT();
  const { session } = useSession();
  const excerpt = <ReplyExcerpt reply={reply} origin={session.origin} originId={session.tabId} />;
  return (
    // Selecting and using a reply preserves the current pane as the cursor target.
    <fieldset className="min-w-0" onFocus={(event) => event.stopPropagation()}>
      {collapsed ? (
        <details className="mint-disclosure">
          <summary>{t("writing.reply.useExcerpt")}</summary>
          {excerpt}
        </details>
      ) : (
        excerpt
      )}
    </fieldset>
  );
}

function Suggestions({ turn, index, comparing = false, onCompare, onRewrite }: TurnContentProps) {
  const t = useT();
  const { session, tab, connections } = useSession();
  const { editor } = session.origin;
  const draft = useDraft(editor);
  const busy = useStore(session, isBusy);
  const showSource = useStore(session, (state) => state.showSource);
  const { suggestions = [] } = turn;
  const connection = connections.recipients.find((candidate) =>
    sameRecipient(candidate, turn.recipientId),
  );

  return suggestions.map((suggestion, position) => {
    const place = { turn: index, position };
    const status = reviewStatus(suggestion, draft);
    const current = currentText(suggestion, draft);
    const located = suggestion.range.hasBoundaries();
    const pending = status === "preview";
    const revertible = suggestion.status === "applied" && suggestion.appliedText !== undefined;
    const reverted = !pending && revertible && located && current === suggestion.before;
    const canUndo = !pending && revertible && !reverted;
    const changedSince = canUndo && (!located || current !== suggestion.appliedText);
    const blocked = tab.external ? "disk" : located ? undefined : "boundaries";
    const open = (pending || canUndo) && !blocked;
    return (
      <ProposedSelectionEdit
        key={suggestion.id}
        label={t("writing.edit.position", {
          index: String(position + 1),
          total: String(suggestions.length),
        })}
        before={suggestion.before}
        after={suggestion.appliedText ?? suggestion.after}
        status={reverted ? "reverted" : status}
        showAppliedComparison={!pending && revertible}
        source={showSource}
        current={(pending && current !== suggestion.before) || changedSince ? current : undefined}
        blocked={pending || canUndo ? blocked : undefined}
        busy={busy}
        recipient={connection ? writingRecipientLabel(t, connection) : turn.recipient}
        conversation={
          <>
            {suggestion.note && (
              <p className="whitespace-pre-wrap wrap-anywhere">{suggestion.note}</p>
            )}
            {suggestion.comments?.map(({ id, instruction, reply }) => (
              <div key={id} className="space-y-1 border-s-2 border-(--mint-line) ps-2.5">
                <p className="font-medium">{instruction}</p>
                <UsableReply reply={reply} />
              </div>
            ))}
          </>
        }
        onApply={
          open && pending
            ? async () => {
                if ((await session.accept(place, current)) && !comparing) editor.focus();
              }
            : undefined
        }
        onDiscard={pending ? () => session.discard(place) : undefined}
        onRestore={
          status === "discarded"
            ? () => session.updateSuggestion(place, { status: "preview" })
            : undefined
        }
        onRevert={
          open && canUndo
            ? async () => {
                if (await session.revert([suggestion], current)) onCompare();
              }
            : undefined
        }
        onKeepCurrent={changedSince ? () => session.keep(suggestion) : undefined}
        onRewrite={
          open && pending && connection
            ? (prompt) => onRewrite(turn, place, current, prompt)
            : undefined
        }
      />
    );
  });
}
