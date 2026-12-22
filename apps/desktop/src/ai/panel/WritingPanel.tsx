import type { MintEditor } from "@mint/editor";
import {
  Activity,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePlatform } from "../../platform/context.ts";
import { useDialect } from "../../settings/useDialect.ts";
import { useSettings } from "../../settings/useSettings.ts";
import { useTabStore } from "../../tabs/context.ts";
import { useStore } from "../observable.ts";
import { stopTrackingWritingResult } from "../record-writing-result.ts";
import { restoreSession, startSession } from "../session/open-session.ts";
import { isBusy, type WritingSession } from "../session/writing-session.ts";
import { useTemporarySessionClose } from "../useTemporarySessionClose.tsx";
import type {
  PanelRequest,
  WritingAssistantProps,
  WritingPlacement,
} from "../WritingAssistant.tsx";
import type { WritingSelection } from "../writing-selection.ts";
import { SessionReport } from "./SessionReport.tsx";
import { SessionView, type SessionViewProps } from "./SessionView.tsx";
import { useUnsentMessage } from "./useComposer.ts";
import { useOpenSession } from "./useOpenSession.ts";

export interface WritingPanelProps extends WritingAssistantProps {
  readonly editor: MintEditor;
  readonly request: PanelRequest;
  readonly placement: WritingPlacement;
  readonly onPlacement: (placement: WritingPlacement) => void;
  readonly onResumeIn: (placement: WritingPlacement) => void;
  /** Ends the panel for this tab, for example with a temporary session. */
  readonly onClose: () => void;
}

/** Where a review was opened from, so closing it leads back there. */
export interface ReviewStart {
  readonly returnToTab: number;
}

function sameSelection({ range }: WritingSelection, other: WritingSelection) {
  const [a, b] = [range.current(), other.range.current()];
  return b.from === b.to || (a.from === b.from && a.to === b.to);
}

/** Holds the writing session of one tab and decides what each request does with it. */
export function WritingPanel(props: WritingPanelProps) {
  const { editor, tab, request, placement, onPlacement, onResumeIn, onActivate } = props;
  const platform = usePlatform();
  const store = useTabStore();
  const { settings } = useSettings();
  const [session, setSession] = useState<WritingSession | null>(null);
  const root = session?.origin.folder;
  const dialect = useDialect(!!root && settings.wikilinkFolders.includes(root));
  const currentDialect = useRef(dialect);
  currentDialect.current = dialect;
  // Unsent words and material belong to the tab: asking about other text keeps them. What was sent
  // stays with its task.
  const unsent = useUnsentMessage();
  const [askedAgain, setAskedAgain] = useState<object | null>(null);
  const [reviewStart, setReviewStart] = useState<ReviewStart | null>(null);
  const options = { platform, store, tabId: tab.id, dialect: () => currentDialect.current };

  /** A session with a conversation keeps running in the task list; an unused one is dropped. */
  function replaceSession(next: WritingSession) {
    session?.close();
    unsent.named.clearSent();
    setSession(next);
  }

  const receive = useEffectEvent((request: PanelRequest) => {
    const occupied = !!session && (session.busy || session.temporary);
    if (request.kind === "restore") {
      const { task, returnToTab, complete } = request.restore;
      if (occupied) {
        complete(session.temporary ? "temporary" : false);
        return;
      }
      stopTrackingWritingResult(platform.writingTasks, task.id);
      replaceSession(restoreSession(options, editor, task, returnToTab === undefined));
      setReviewStart(returnToTab === undefined ? null : { returnToTab });
      onPlacement("sidebar");
      onResumeIn("sidebar");
      complete(true);
      return;
    }
    const { ask, selection } = request;
    // Asking again while the composer is open, without choosing other text, returns to it.
    const returns =
      !!session &&
      (occupied || (!!placement && !ask.folder && sameSelection(session.origin, selection)));
    if (returns) {
      selection.range.release();
      // Beside the text there is only room for the answer; the next message goes in the sidebar.
      const answered = session.ledger.getState().turns.length > 0;
      if (occupied || answered) onPlacement("sidebar");
      setAskedAgain({});
      return;
    }
    replaceSession(startSession(options, { ...selection, folder: ask.folder }));
    setReviewStart(null);
    const start = ask.folder ? "sidebar" : "inline";
    onPlacement(start);
    onResumeIn(start);
  });
  useLayoutEffect(() => receive(request), [request]);

  // The tab closes its session itself. This covers an editor that is replaced while the tab stays.
  useEffect(() => () => session?.close(), [session]);

  const end = useCallback(() => {
    setSession(null);
    props.onClose();
  }, [props.onClose]);

  useOpenSession(session, {
    onFocus(returnToTab) {
      onActivate();
      onPlacement("sidebar");
      if (returnToTab !== undefined) setReviewStart({ returnToTab });
    },
    onRemoved: end,
  });
  // Closing the panel is a pause: save what was waiting for one.
  useEffect(() => {
    if (!placement) session?.flush();
  }, [placement, session]);

  if (!session || session.origin.editor !== editor) return null;
  return (
    <OpenSession
      key={session.origin.id}
      {...props}
      session={session}
      unsent={unsent}
      askedAgain={askedAgain}
      reviewStart={reviewStart}
      onReviewStarted={() => setReviewStart(null)}
      onEnd={end}
    />
  );
}

/**
 * A session, on screen or behind the text. React takes down the effects of what is hidden, so
 * whatever must go on working then stands beside the view: its report, and the question asked
 * before a temporary session is lost.
 */
function OpenSession({
  onEnd,
  ...props
}: Omit<SessionViewProps, "placement" | "heading" | "onViewChanges" | "onEndTemporary"> &
  Pick<WritingPanelProps, "placement"> & { readonly onEnd: () => void }) {
  const { session, tab, active, placement, onPlacement } = props;
  const store = useTabStore();
  const temporary = useStore(session, (state) => state.temporary);
  const busy = useStore(session, isBusy);
  const hasEdits = useStore(session.ledger, ({ turns }) => !!turns.at(-1)?.suggestions?.length);
  const heading = useRef<HTMLSpanElement>(null);

  function viewChanges() {
    onPlacement("sidebar");
    requestAnimationFrame(() => heading.current?.focus());
  }

  const temporaryClose = useTemporarySessionClose({
    store,
    tabId: tab.id,
    temporary,
    busy,
    canCleanup: () => !session.busy,
    onBeforeGuardOpen: () => onPlacement("sidebar"),
    cleanup: () => session.discardTemporaryCopy(),
    onConfirmed: onEnd,
    onReview: placement === "inline" && hasEdits ? viewChanges : undefined,
  });

  return (
    <>
      <SessionReport
        session={session}
        tab={tab}
        background={!active || !placement}
        onReveal={() => onPlacement("sidebar")}
      />
      <Activity mode={placement ? "visible" : "hidden"}>
        <SessionView
          {...props}
          placement={placement ?? "sidebar"}
          heading={heading}
          onViewChanges={viewChanges}
          onEndTemporary={temporaryClose.openConfirm}
        />
      </Activity>
      {temporaryClose.dialog}
    </>
  );
}
