import { useT } from "../../i18n/index.ts";
import { useStore } from "../observable.ts";
import { comparedTarget } from "../session/proposal-target.ts";
import { savedRange, type Turn } from "../session/suggestion-ledger.ts";
import { isBusy } from "../session/writing-session.ts";
import { useWritingCallLimit, WritingCallPlan } from "../WritingCallLimit.tsx";
import { sameRecipient, type WritingRecipient } from "../writing-recipients.ts";
import { OtherRecipient } from "./OtherRecipient.tsx";
import { useSession } from "./session-context.ts";

/** The connections that can answer the same message as this turn. */
export function comparableRecipients(turn: Turn, recipients: readonly WritingRecipient[]) {
  const first = turn.baseline?.requests[0];
  if (!turn.id || !first || turn.alternativeTo || (turn.status ?? "complete") !== "complete")
    return [];
  return recipients.filter(
    (candidate) =>
      !sameRecipient(candidate, turn.recipientId) &&
      (!first.folderDocuments || (candidate.kind === "agent" && candidate.access === "taskCopy")),
  );
}

/** Send exactly the same message to another connection and compare the two replies. */
export function CompareReplies({
  turn,
  recipients,
  folderPaths,
  onSent,
}: {
  readonly turn: Turn;
  readonly recipients: readonly WritingRecipient[];
  readonly folderPaths?: readonly string[];
  readonly onSent: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const busy = useStore(session, isBusy);
  const limit = useWritingCallLimit();
  const { baseline } = turn;
  const first = baseline?.requests[0];
  if (!baseline || !first) return null;
  const { requests, scope } = baseline;
  const { responseFormat, folderDocuments: documents } = first;
  const { editor, range, folder } = session.origin;
  const editing = responseFormat === "replacement" || !!documents;
  const text = scope === "document" ? first.taskContext?.currentDraft?.text : first.selectedText;

  const send = (recipient: WritingRecipient, label: string) => {
    void session.send(
      {
        request: first,
        authorInstruction: turn.instruction,
        action: editing ? "preview" : "comment",
        scope,
        target:
          responseFormat === "replacement" && text !== undefined
            ? comparedTarget(
                editor,
                text,
                scope === "selection" ? () => savedRange(range) : undefined,
              )
            : undefined,
        folder:
          documents && folder && folderPaths
            ? { root: folder, paths: folderPaths, documents, diskBaselines: new Map() }
            : undefined,
        searchFolder: turn.searchFolder ?? null,
        callLimit: limit.limit,
        alternativeTo: turn.id,
        replay: requests,
      },
      recipient,
      label,
    );
    onSent();
  };

  return (
    <fieldset className="mint-fieldset space-y-2">
      <legend>{t("writing.compare.retry")}</legend>
      <OtherRecipient
        options={recipients}
        requests={requests}
        searchFolder={turn.searchFolder}
        disabled={busy || limit.invalid || (!!documents && !folderPaths)}
        sendLabel={(recipient) => t("writing.compare.send", { recipient })}
        onSend={send}
      >
        <p className="mint-hint">
          {t(editing ? "writing.preview" : "writing.comment")} · {t(`writing.scope.${scope}`)}
        </p>
        <WritingCallPlan
          requests={requests}
          limit={limit}
          folderFileCount={documents?.length}
          fixed
        />
      </OtherRecipient>
    </fieldset>
  );
}
