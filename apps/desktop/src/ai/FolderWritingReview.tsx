import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { baseName, parentPath } from "../paths.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { FolderChange, FolderChangeProblem } from "./folder-changes.ts";
import { useStore } from "./observable.ts";
import { ProposedSelectionEdit } from "./ProposedSelectionEdit.tsx";
import { useSession } from "./panel/session-context.ts";
import type { Turn } from "./session/suggestion-ledger.ts";
import { isBusy } from "./session/writing-session.ts";

/** The files a folder task wants to change, or has changed, each with its own decision. */
export function FolderWritingReview({
  turn,
  index,
  changes,
}: {
  readonly turn: Turn;
  readonly index: number;
  readonly changes: readonly FolderChange[];
}) {
  const t = useT();
  const { session } = useSession();
  const busy = useStore(session, isBusy);
  const showSource = useStore(session, (state) => state.showSource);
  const [failure, setFailure] = useState<{ position: number; kind: FolderChangeProblem }>();
  const batch = turn.direct;
  const applied = new Set(
    changes.filter(({ status }) => status === "applied").map(({ path }) => path),
  );

  async function apply(position: number) {
    setFailure(undefined);
    const kind = await session.applyFile(turn, position);
    if (kind) setFailure({ position, kind });
  }

  return (
    <section aria-label={t("writing.folder.changes")} className="space-y-2 text-[13px]">
      <h3 className="flex items-center gap-1.5 font-medium">
        <Icon name="folder" size={14} className="shrink-0 text-(--mint-muted)" />
        {t("writing.folder.changes")}
      </h3>
      {!changes.length && <p className="mint-hint">{t("writing.edit.unchanged")}</p>}
      {batch && (
        <div className="flex flex-wrap gap-1.5 empty:hidden">
          {changes.some(({ status }) => status === "preview") && (
            <Button
              icon="history"
              className="mint-btn-sm"
              disabled={busy}
              onClick={() => void session.changeFolder(index, "write")}
            >
              {t("writing.folder.retry")}
            </Button>
          )}
          {applied.size > 0 && (
            <Button
              icon="undo"
              className="mint-btn-sm"
              disabled={busy}
              onClick={() => void session.changeFolder(index, "revert")}
            >
              {t("writing.edit.revertAll")}
            </Button>
          )}
        </div>
      )}
      {changes.map((change, position) => {
        const { path, from, before, text, requires, status } = change;
        const kind =
          from === undefined
            ? before === undefined
              ? "create"
              : "modify"
            : parentPath(from) === parentPath(path)
              ? "rename"
              : baseName(from) === baseName(path)
                ? "move"
                : "moveRename";
        const blocked = requires.some((destination) => !applied.has(destination));
        if (status === "outside")
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: Rejected duplicate paths stay in reply order.
            <p key={position} className="mint-notice mint-notice-warn">
              {t("writing.folder.outside", { path })}
            </p>
          );
        return (
          <ProposedSelectionEdit
            // biome-ignore lint/suspicious/noArrayIndexKey: Positions identify proposals within one fixed reply.
            key={position}
            label={t(`writing.folder.${kind}`, { path, from: from ?? "" })}
            icon="file"
            before={before ?? ""}
            after={text}
            status={status}
            statusLabel={batch && status === "applied" ? t("writing.folder.written") : undefined}
            source={showSource}
            showAppliedComparison={change.undoResult === "conflict" && change.current !== undefined}
            current={change.current}
            busy={busy}
            applyDisabled={blocked}
            onApply={!batch && status === "preview" ? () => void apply(position) : undefined}
            onDiscard={
              status === "preview"
                ? () => session.decideFile(turn, position, "discarded")
                : undefined
            }
            conversation={
              <>
                <ErrorNotice message={change.result && `writing.folder.${change.result}`} />
                <ErrorNotice
                  message={change.undoResult && `writing.folder.undo.${change.undoResult}`}
                />
                {requires.length > 0 && (
                  <p className="mint-hint">
                    {t("writing.folder.requires", { paths: requires.join(", ") })}
                  </p>
                )}
                {failure?.position === position && (
                  <ErrorNotice message={`writing.folder.${failure.kind}`} />
                )}
                {batch && status === "applied" && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      icon="undo"
                      className="mint-btn-sm"
                      disabled={busy}
                      onClick={() => void session.changeFolder(index, "revert", position)}
                    >
                      {t("writing.folder.revert")}
                    </Button>
                    {change.undoResult === "conflict" && (
                      <Button
                        className="mint-btn-sm"
                        disabled={busy}
                        onClick={() => session.decideFile(turn, position, "kept")}
                      >
                        {t("writing.edit.keepCurrent")}
                      </Button>
                    )}
                  </div>
                )}
              </>
            }
          />
        );
      })}
    </section>
  );
}
