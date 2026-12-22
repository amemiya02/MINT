import { InlineCompletionRecovery } from "../ai/InlineCompletionRecovery.tsx";
import type { useInlineWritingCompletion } from "../ai/useInlineWritingCompletion.ts";
import { MoveDialog } from "../folder/MoveDialog.tsx";
import { useT } from "../i18n/index.ts";
import { SettingsIssues } from "../settings/SettingsIssues.tsx";
import { ThemeIssue } from "../theme/ThemeIssue.tsx";
import { Notice } from "../ui/Notice.tsx";
import { UpdateNotice, type useUpdates } from "../updates/updates.tsx";
import type { DocumentMoves } from "./useDocumentMoves.ts";

/** What the window has to say above the editor: failures, offers to undo, available updates. */
export function WindowNotices({
  updates,
  errors,
  moves,
  folder,
  completion,
}: {
  readonly updates: ReturnType<typeof useUpdates>;
  readonly errors: readonly { readonly text: string; readonly dismiss: () => void }[];
  readonly moves: DocumentMoves;
  readonly folder: string | null;
  readonly completion: ReturnType<typeof useInlineWritingCompletion>;
}) {
  const t = useT();
  return (
    <>
      <UpdateNotice updates={updates} />
      <SettingsIssues />
      <ThemeIssue />
      {errors.map(({ text, dismiss }) => (
        <Notice key={text} onDismiss={dismiss}>
          {text}
        </Notice>
      ))}
      {moves.done && (
        <Notice
          tone="info"
          onDismiss={moves.done.dismiss}
          actions={[{ label: t("move.undo"), run: moves.done.undo }]}
        >
          {t("move.done", { from: moves.done.from, to: moves.done.to })}
        </Notice>
      )}
      {moves.preview && folder && (
        <MoveDialog
          preview={moves.preview}
          folder={folder}
          onClose={moves.cancel}
          onChoose={moves.confirm}
        />
      )}
      {completion.failure && (
        <InlineCompletionRecovery failure={completion.failure} dismiss={completion.dismiss} />
      )}
    </>
  );
}
