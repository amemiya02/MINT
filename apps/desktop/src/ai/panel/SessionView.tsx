import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useT } from "../../i18n/index.ts";
import { usePlatform } from "../../platform/context.ts";
import { useTabStore } from "../../tabs/context.ts";
import { tabName } from "../../tabs/tab-name.ts";
import { isComposing } from "../../ui/composing.ts";
import { Button, Checkbox, CloseButton, ErrorNotice } from "../../ui/controls.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useStore } from "../observable.ts";
import { ExportWritingSkillButton } from "../SavedWritingSkills.tsx";
import {
  makeWritingSkillDraft,
  type SavedWritingSkill,
  type WritingSkillDraft,
} from "../saved-writing-skills.ts";
import type { WritingTaskInput } from "../session/attempt.ts";
import { isApplied, type SuggestionPlace, type Turn } from "../session/suggestion-ledger.ts";
import { isBusy, type WritingSession } from "../session/writing-session.ts";
import { savedTasks, useLoaded, watchChanges } from "../useLoaded.ts";
import { useWritingRecipients } from "../useWritingRecipients.tsx";
import {
  sameRecipient,
  type WritingRecipient,
  writingRecipientLabel,
} from "../writing-recipients.ts";
import { type SavedReviewLink, writingTaskWrites } from "../writing-tasks.ts";
import type { WritingToolPlan } from "../writing-tool-call.ts";
import { comparableRecipients } from "./CompareReplies.tsx";
import { ComposerForm } from "./ComposerForm.tsx";
import { type Comparing, Conversation } from "./Conversation.tsx";
import { DirectEditSummary } from "./DirectEditSummary.tsx";
import { canRetry, FailedAttempt } from "./FailedAttempt.tsx";
import { SectionReview } from "./SectionReview.tsx";
import { quotedText } from "./SentMaterial.tsx";
import { SkillTrial } from "./SkillTrial.tsx";
import { SessionContext, useSession } from "./session-context.ts";
import { useComposer, type useUnsentMessage } from "./useComposer.ts";
import { useDraft } from "./useDraft.ts";
import type { ReviewStart, WritingPanelProps } from "./WritingPanel.tsx";

const quiet = "mint-btn-ghost mint-btn-sm";

export interface SessionViewProps extends WritingPanelProps {
  readonly session: WritingSession;
  readonly placement: "inline" | "sidebar";
  readonly unsent: ReturnType<typeof useUnsentMessage>;
  /** A new object each time the author asks about the same text again. */
  readonly askedAgain: object | null;
  readonly reviewStart: ReviewStart | null;
  readonly onReviewStarted: () => void;
  readonly heading: RefObject<HTMLSpanElement | null>;
  /** Show the proposed edits in the sidebar. */
  readonly onViewChanges: () => void;
  /** Ask whether to end a temporary session, which nothing can bring back. */
  readonly onEndTemporary: () => void;
}

/** Whether this document has saved tasks. Asks for that alone; the tasks load when they are opened. */
function useHasSavedTasks(path: string | null) {
  const { writingTasks } = usePlatform();
  // Without an answer the button stays hidden; the menu still opens the saved tasks.
  const { value } = useLoaded(
    () => path !== null && writingTaskWrites(writingTasks).then(() => writingTasks.has(path)),
    [writingTasks, path],
    watchChanges(savedTasks),
  );
  // An untitled document has no saved tasks to come back to.
  return path !== null && !!value;
}

/** One writing task on screen: beside the text, in the sidebar, or as a focused review. */
export function SessionView(props: SessionViewProps) {
  const { session, tab, folder, unsent, placement, onPlacement, active, settingsOpen, onSettings } =
    props;
  const { onViewChanges: viewChanges } = props;
  const tabId = tab.id;
  const t = useT();
  const { writingTasks } = usePlatform();
  const store = useTabStore();
  const hasSavedTasks = useHasSavedTasks(tab.path);
  const { origin, ledger } = session;
  const { editor } = origin;
  const sidebar = placement === "sidebar";
  const { ready, temporary, title, sending, attempt, saveFailed } = useStore(
    session,
    (state) => state,
  );
  const busy = useStore(session, isBusy);
  const turns = useStore(ledger, (state) => state.turns);
  const [trial, setTrial] = useState<WritingSkillDraft | null>(null);
  const [savedSkill, setSavedSkill] = useState<SavedWritingSkill | null>(null);
  const connections = useWritingRecipients(settingsOpen);
  const { recipients } = connections;
  const shown = { session, tab, folder, connections, onSettings };
  const composer = useComposer(shown, { unsent });
  const [error, setError] = useState<"writing.folderRead" | null>(null);
  const [comparing, setComparing] = useState<Comparing>(null);
  // Once the other connection has answered, both replies open side by side.
  const answered = attempt?.status === "complete" && attempt.task.alternativeTo ? attempt.id : null;
  const [lastAnswered, setLastAnswered] = useState(answered);
  if (answered !== lastAnswered) {
    setLastAnswered(answered);
    if (answered && active) setComparing({ show: answered });
  }
  const [reviewing, setReviewing] = useState<ReviewStart | null>(null);
  const [composing, setComposing] = useState(false);
  const container = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = turns.at(-1);
  const taskPreferences = composer.preferences.task;
  useEffect(() => {
    session.taskPreferences = taskPreferences;
  }, [session, taskPreferences]);

  const close = () => {
    if (temporary) return props.onEndTemporary();
    onPlacement(null);
    editor.focus();
  };

  // Focus follows the author: to the conversation when returning, to the message when asking.
  const focus = useEffectEvent((asking: boolean) => {
    if (!active || settingsOpen || reviewing) return;
    const writes = asking || !sidebar || !turns.length;
    if (writes && input.current) input.current.focus();
    else if (asking || sidebar) container.current?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    if (!settingsOpen) focus(false);
  }, [settingsOpen]);
  useLayoutEffect(() => {
    if (props.askedAgain) focus(true);
  }, [props.askedAgain]);

  const newMessage = sending && !sending.task.rewrite ? sending.id : null;
  useEffect(() => {
    if (newMessage) container.current?.scrollTo({ top: container.current.scrollHeight });
  }, [newMessage]);
  useEffect(() => {
    if (ready && container.current) container.current.scrollTop = session.reviewScroll;
  }, [ready, session]);

  const beginReview = useEffectEvent((start: ReviewStart) => {
    openReview(start.returnToTab);
    props.onReviewStarted();
  });
  useEffect(() => {
    if (ready && props.reviewStart) beginReview(props.reviewStart);
  }, [ready, props.reviewStart]);

  function openReview(returnToTab = tabId) {
    session.captureReading();
    setReviewing({ returnToTab });
  }

  function closeReview(returnToOriginal = true) {
    session.save();
    session.restoreReading();
    const returnTo = reviewing?.returnToTab ?? tabId;
    setReviewing(null);
    onPlacement(temporary && returnToOriginal ? "sidebar" : null);
    if (!returnToOriginal) return;
    if (returnTo !== tabId && store.getState().tabs.some(({ id }) => id === returnTo))
      store.activate(returnTo);
    else editor.focus();
  }

  async function openOtherReview({ id, path }: SavedReviewLink) {
    await writingTaskWrites(writingTasks);
    const task = (await writingTasks.list(path, true)).find(
      (task) => task.id === id && task.path === path,
    );
    if (!task) return false;
    const result = await props.onOpenReview(task, reviewing?.returnToTab ?? tabId);
    if (result === true) {
      // The dialog goes first. React updates what is in a hidden panel only when it has time, and
      // while this dialog is there, leaving the other review cannot return the focus to the text.
      flushSync(() => setReviewing(null));
      closeReview(false);
    }
    return result;
  }

  async function send() {
    const { recipient, tool } = composer;
    if (!recipient) return;
    setError(null);
    const task = await composer.prepare();
    if (task === "folderRead") setError("writing.folderRead");
    if (!task || task === "folderRead") return;
    setComposing(false);
    if (!sidebar) editor.focus();
    unsent.outgoing.current = { request: task.request, words: composer.instruction };
    await deliver(task, recipient, tool.plan);
  }

  async function deliver(
    task: WritingTaskInput,
    recipient: WritingRecipient,
    tool?: WritingToolPlan,
  ) {
    const through = await composer.deliver(task, recipient, tool);
    const { outgoing } = unsent;
    const words = outgoing.current?.request === task.request ? outgoing.current.words : null;
    if (through) {
      if (words === null) return;
      outgoing.current = null;
      setComposing(false);
      if (composer.sent(words)) unsent.named.markSent();
      return;
    }
    // The message waits in the composer as the author wrote it, or comes back to it: only there
    // can it be made shorter.
    const { capacity } = session.getState().attempt?.failure ?? {};
    if (words === null && !capacity) return;
    if (words === null) composer.bringBack(task.authorInstruction ?? task.request.instruction);
    else if (words === composer.instruction) composer.changeAction(task.action);
    setComposing(true);
  }

  async function rewrite(turn: Turn, place: SuggestionPlace, current: string, prompt: string) {
    const recipient = recipients.find((candidate) => sameRecipient(candidate, turn.recipientId));
    const suggestion = ledger.at(place);
    if (!recipient || !suggestion || !composer.preferences.available) return false;
    return session.send(
      {
        request: {
          instruction: prompt,
          preferences: composer.preferences.request,
          selectedText: current,
          history: [
            { instruction: turn.skillInstruction ?? turn.instruction, reply: suggestion.after },
          ],
          responseFormat: "replacement",
        },
        action: "preview",
        scope: "selection",
        searchFolder: null,
        rewrite: { ...place, current },
      },
      recipient,
      writingRecipientLabel(t, recipient),
    );
  }

  const closeButton = temporary ? (
    <Button icon="close" className={quiet} onClick={close}>
      {t("writing.temporary.close")}
    </Button>
  ) : (
    <CloseButton onClick={close} />
  );

  const finished = !busy && (latest?.status ?? "complete") === "complete";
  if (
    reviewing ||
    (!sidebar && finished && !composing && latest?.direct && latest.suggestions?.length)
  )
    return (
      <SessionContext value={shown}>
        {reviewing ? (
          <SectionReview onOpenFile={openOtherReview} onClose={() => closeReview()} />
        ) : (
          latest && (
            <DirectEditSummary
              turn={latest}
              close={closeButton}
              onChanges={viewChanges}
              onReview={() => openReview()}
              onCompare={
                comparableRecipients(latest, recipients).length
                  ? () => {
                      setComparing({ ask: latest.id });
                      viewChanges();
                    }
                  : undefined
              }
            />
          )
        )}
      </SessionContext>
    );

  const Container = sidebar ? "aside" : "section";
  const shownTurns = sidebar ? turns : turns.slice(-1);
  const writing = sidebar || !turns.length || composing;
  return (
    <SessionContext value={shown}>
      <Container
        ref={container}
        tabIndex={-1}
        aria-label={t(sidebar ? "writing.title" : "writing.ask")}
        className={`mint-scroll z-10 flex flex-col gap-3 overflow-auto p-3 text-[13px] ${
          sidebar
            ? "min-h-0 min-w-0 border-t border-(--mint-line) bg-(--mint-bg) md:border-s md:border-t-0"
            : "mint-popover absolute right-3 bottom-3 max-h-[70%] w-[min(36rem,calc(100%-1.5rem))]"
        }`}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || isComposing(event)) return;
          event.stopPropagation();
          close();
        }}
        onScroll={(event) => {
          if (event.target !== event.currentTarget) return;
          session.reviewScroll = event.currentTarget.scrollTop;
          session.touch();
        }}
      >
        <header className="-my-0.5 flex flex-wrap items-center justify-between gap-2">
          <span ref={props.heading} tabIndex={-1} className="flex items-center gap-1.5 font-medium">
            <Icon name="textCursor" size={14} className="text-(--mint-accent)" />
            {t(sidebar ? "writing.title" : "writing.ask")}
          </span>
          <div className="flex items-center gap-1">
            {temporary && (
              <span className="mint-badge mint-badge-accent">{t("writing.temporary.label")}</span>
            )}
            {(title || hasSavedTasks) && !temporary && (
              <Button icon="history" className={quiet} onClick={props.onTasks}>
                {t("writing.tasks")}
              </Button>
            )}
            {closeButton}
          </div>
        </header>
        {sidebar && <Subject />}
        {sidebar && <RevertAll onCompare={viewChanges} />}
        <ReviewOptions turns={shownTurns} onReview={() => openReview()} />
        <Conversation
          latestOnly={!sidebar}
          folderPaths={composer.folderPaths}
          comparing={comparing}
          onComparing={setComparing}
          onCompare={viewChanges}
          onRewrite={rewrite}
          onSaveSkill={
            trial
              ? undefined
              : (turn) => {
                  setSavedSkill(null);
                  setTrial(makeWritingSkillDraft(t, turn));
                }
          }
        />
        {!busy && canRetry(attempt) && (
          <FailedAttempt
            attempt={attempt}
            tool={composer.toolAgain(attempt)}
            onSend={(...message) => void deliver(...message)}
          />
        )}
        <ErrorNotice message={error ?? (saveFailed && "writing.tasks.saveFailed")} />
        {savedSkill && (
          <div className="flex flex-wrap items-center gap-2">
            <Icon name="check" size={14} className="shrink-0 text-(--mint-success-fg)" />
            <p role="status" className="min-w-0 flex-1 text-[12.5px] wrap-anywhere">
              {t("writing.skill.saved", { id: savedSkill.id })}
            </p>
            <ExportWritingSkillButton skill={savedSkill} />
          </div>
        )}
        {trial ? (
          <SkillTrial
            initial={trial}
            inSidebar={sidebar}
            onSaved={(skill) => {
              setSavedSkill(skill);
              setTrial(null);
            }}
            onClose={() => setTrial(null)}
          />
        ) : writing ? (
          !sending && (
            <ComposerForm
              composer={composer}
              inSidebar={sidebar}
              input={input}
              onSend={() => void send()}
            />
          )
        ) : (
          <Button
            icon="panelRight"
            className="mint-btn-ghost self-start"
            onClick={() => onPlacement("sidebar")}
          >
            {t("writing.continue")}
          </Button>
        )}
      </Container>
    </SessionContext>
  );
}

/** What the task is about: a folder, or the passage it started from. */
function Subject() {
  const t = useT();
  const { session, tab } = useSession();
  const { folder, text, editor, range } = session.origin;
  const [missing, setMissing] = useState(false);

  function locate() {
    const { from, to } = range.current();
    setMissing(from === to);
    if (from === to) return;
    editor.setSelection({ anchor: from, head: to, scrollIntoView: true });
    editor.focus();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
      <span className="mint-hint flex min-w-0 items-center gap-1.5">
        <Icon name={folder ? "folder" : "file"} size={14} className="shrink-0" />
        {folder ? t("writing.tasks.folder", { folder }) : tabName(t, tab)}
      </span>
      {!folder && text && (
        <>
          <Button icon="locate" className={quiet} onClick={locate}>
            {t("writing.locate")}
          </Button>
          <pre
            className={`max-h-24 basis-full border-s-2 border-(--mint-accent) ps-3 text-[12.5px] text-(--mint-muted) ${quotedText}`}
          >
            {text}
          </pre>
        </>
      )}
      {missing && <ErrorNotice message="writing.missingSelection" className="basis-full" />}
    </div>
  );
}

function RevertAll({ onCompare }: { readonly onCompare: () => void }) {
  const t = useT();
  const { session } = useSession();
  const busy = useStore(session, isBusy);
  const draft = useDraft(session.origin.editor);
  const edits = useStore(session.ledger, (state) => state.turns).flatMap(
    (turn) => turn.suggestions ?? [],
  );
  if (!edits.some((suggestion) => isApplied(suggestion, draft))) return null;
  return (
    <Button
      icon="undo"
      className="self-start"
      disabled={busy}
      onClick={() =>
        void session.revert(edits).then((needsComparison) => needsComparison && onCompare())
      }
    >
      {t("writing.edit.revertAll")}
    </Button>
  );
}

function ReviewOptions({
  turns,
  onReview,
}: {
  readonly turns: readonly Turn[];
  readonly onReview: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const showSource = useStore(session, (state) => state.showSource);
  const hasSuggestions = turns.some((turn) => turn.suggestions?.length);
  if (!hasSuggestions && !turns.some((turn) => turn.folderChanges?.length)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasSuggestions && <Button onClick={onReview}>{t("writing.review.title")}</Button>}
      <Checkbox
        className="mint-hint"
        checked={showSource}
        onChange={session.setShowSource}
        label={t("writing.edit.source")}
      />
    </div>
  );
}
