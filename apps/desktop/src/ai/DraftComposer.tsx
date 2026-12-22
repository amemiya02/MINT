import type { MintEditor } from "@mint/editor";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { useDialect } from "../settings/useDialect.ts";
import { useTabStore } from "../tabs/context.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Button, ErrorNotice, HoldKeyboard } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { useStore } from "./observable.ts";
import { AppliedDraft } from "./panel/AppliedDraft.tsx";
import { ComposerFields } from "./panel/ComposerForm.tsx";
import { canRetry, FailedAttempt } from "./panel/FailedAttempt.tsx";
import { ArrivingReply, SendingControls } from "./panel/SendingAttempt.tsx";
import { quotedText } from "./panel/SentMaterial.tsx";
import { SessionReport } from "./panel/SessionReport.tsx";
import { SessionContext } from "./panel/session-context.ts";
import { useComposer, useUnsentMessage } from "./panel/useComposer.ts";
import { useOpenSession } from "./panel/useOpenSession.ts";
import { ReplyExcerpt } from "./ReplyExcerpt.tsx";
import { startSession } from "./session/open-session.ts";
import type { WritingSession } from "./session/writing-session.ts";
import { useTemporarySessionClose } from "./useTemporarySessionClose.tsx";
import { useWritingRecipients } from "./useWritingRecipients.tsx";
import { captureWritingSelection } from "./writing-selection.ts";

interface DraftComposerProps {
  readonly folder: string | null;
  readonly tab: Tab;
  readonly active: boolean;
  readonly settingsOpen: boolean;
  readonly canApplyDraft: () => boolean;
  readonly onDraft: (text: string) => boolean;
  readonly onClose: (tabId: number) => void;
  readonly onSettings: () => void;
}

/** Ask for the first text of a blank page. */
export function DraftComposer(props: DraftComposerProps) {
  const tabId = props.tab.id;
  const platform = usePlatform();
  const store = useTabStore();
  const editor = store.editor(tabId);
  const dialect = useDialect();
  const currentDialect = useRef(dialect);
  currentDialect.current = dialect;
  const [session, setSession] = useState<WritingSession | null>(null);

  useLayoutEffect(() => {
    const page = editor && captureWritingSelection(editor, true);
    if (!page) return;
    const started = startSession(
      { platform, store, tabId, dialect: () => currentDialect.current },
      page,
    );
    setSession(started);
    return () => started.close();
  }, [editor, platform, store, tabId]);

  if (!editor || session?.origin.editor !== editor) return props.active && <HoldKeyboard />;
  return <Draft {...props} session={session} editor={editor} />;
}

function Draft({
  session,
  editor,
  folder,
  tab,
  active,
  settingsOpen,
  canApplyDraft,
  onDraft,
  onClose,
  onSettings,
}: DraftComposerProps & { readonly session: WritingSession; readonly editor: MintEditor }) {
  const tabId = tab.id;
  const t = useT();
  const store = useTabStore();
  const title = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const { sending, attempt, temporary, saveFailed } = useStore(session, (state) => state);
  const turns = useStore(session.ledger, (state) => state.turns);
  const latest = turns.at(-1);
  const connections = useWritingRecipients(settingsOpen);
  const shown = { session, tab, folder, connections, onSettings };
  const composer = useComposer(shown, { unsent: useUnsentMessage(), drafting: true });
  const [error, setError] = useState<MessageKey | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [showReply, setShowReply] = useState(false);
  const [revertedId, setRevertedId] = useState<string | null>(null);
  const received = latest?.status === "complete" && latest.id !== revertedId ? latest : undefined;
  const applied = received?.direct ? received : undefined;

  useOpenSession(session, {
    onFocus: reveal,
    onRemoved: () => onClose(tabId),
  });

  function reveal() {
    store.activate(tabId);
    setCollapsed(false);
    setShowReply(true);
  }

  const focus = useEffectEvent(() => {
    if (active && !collapsed && !settingsOpen) input.current?.focus();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: Focus returns when either of them closes.
  useLayoutEffect(() => focus(), [collapsed, settingsOpen]);

  // Undoing the draft leaves a blank page again, with nothing here to go with it.
  const emptied = useEffectEvent(() => {
    if (applied && !temporary && canApplyDraft()) onClose(tabId);
  });
  useEffect(
    () =>
      editor.subscribe(({ type }) => {
        if (type === "change") emptied();
      }),
    [editor],
  );

  const temporaryClose = useTemporarySessionClose({
    store,
    tabId,
    temporary,
    shouldPromptOnTabClose: !!sending || !!attempt,
    busy: !!sending,
    canCleanup: () => !session.busy,
    onBeforeGuardOpen: () => setCollapsed(false),
    cleanup: () => session.discardTemporaryCopy(),
    onConfirmed: () => onClose(tabId),
    onReview: applied ? () => setShowReply(true) : undefined,
  });

  function close() {
    if (temporary && (sending || attempt)) temporaryClose.openConfirm();
    else if (!sending) onClose(tabId);
    else {
      setCollapsed(true);
      if (active) editor.focus();
    }
  }

  async function send() {
    const { recipient, tool } = composer;
    if (!recipient) return;
    if (!canApplyDraft()) {
      setError("draft.requiresEmptyUntitled");
      return;
    }
    setError(null);
    const task = await composer.prepare();
    if (!task || task === "folderRead") return;
    await deliver({ ...task, fillPage: onDraft }, recipient, tool.plan);
  }

  async function deliver(...message: Parameters<typeof composer.deliver>) {
    await composer.deliver(...message);
    const { attempt } = session.getState();
    if (attempt?.status === "complete" && store.getState().activeId === tabId) editor.focus();
  }

  return (
    <SessionContext value={shown}>
      <SessionReport
        session={session}
        tab={tab}
        background={!active || collapsed}
        onReveal={reveal}
      />
      {temporaryClose.dialog}
      {applied && (
        <AppliedDraft
          turn={applied}
          showReply={showReply}
          onShowReply={setShowReply}
          onReverted={() => setRevertedId(applied.id ?? null)}
          onCloseTemporary={temporary ? close : undefined}
        />
      )}
      {!applied && collapsed && active && (
        <Button
          icon="textCursor"
          className="mint-btn-sm mx-4 my-2 self-start"
          onClick={() => setCollapsed(false)}
        >
          {t("writing.resume")}
        </Button>
      )}
      {!applied && !collapsed && (
        <form
          aria-labelledby={title}
          className="mint-scroll max-h-[70%] shrink-0 overflow-auto border-b border-(--mint-line) px-4 pt-3 text-[13px]"
          onSubmit={(event) => {
            event.preventDefault();
            if (composer.canSend && !sending) void send();
          }}
        >
          <div className="mx-auto flex w-full max-w-[46rem] flex-col gap-3 pb-3">
            <header className="flex items-center justify-between gap-2">
              <h2 id={title} className="mint-section-title flex min-w-0 items-center gap-1.5">
                <Icon name="textCursor" className="shrink-0 text-(--mint-accent)" />
                {t("command.file.draftWithAi")}
              </h2>
              <Button icon="close" className="mint-btn-ghost mint-btn-sm" onClick={close}>
                {t(
                  temporary && (sending || attempt) ? "writing.temporary.close" : "settings.close",
                )}
              </Button>
            </header>
            {received ? (
              <>
                <p role="alert" className="mint-notice mint-notice-warn">
                  {t("draft.changed")}
                </p>
                <ReplyExcerpt
                  reply={received.reply}
                  origin={session.origin}
                  originId={tabId}
                  onUsed={() => onClose(tabId)}
                />
              </>
            ) : sending ? (
              <>
                <p className="wrap-anywhere">{sending.task.authorInstruction}</p>
                <ArrivingReply />
                <SendingControls sending={sending} />
              </>
            ) : (
              <>
                {canRetry(attempt) && (
                  <FailedAttempt
                    attempt={attempt}
                    tool={composer.toolAgain(attempt)}
                    onSend={(...message) => void deliver(...message)}
                  />
                )}
                {turns.map(
                  ({ id, partial, reply }) =>
                    (partial || reply) &&
                    id !== revertedId && (
                      <section
                        key={id}
                        aria-label={t(partial ? "writing.task.partial" : "writing.calls.retained")}
                        className="mint-panel"
                      >
                        <pre className={`mint-prose max-h-32 ${quotedText}`}>
                          {partial || reply}
                        </pre>
                      </section>
                    ),
                )}
                <ComposerFields composer={composer} input={input} />
              </>
            )}
            <ErrorNotice message={error ?? (saveFailed && "writing.tasks.saveFailed")} />
          </div>
        </form>
      )}
    </SessionContext>
  );
}
