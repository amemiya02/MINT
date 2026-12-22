import { useEffect, useEffectEvent } from "react";
import { usePlatform } from "../../platform/context.ts";
import { useStore } from "../observable.ts";
import type { WritingSession } from "../session/writing-session.ts";
import { announceChange, savedTasks } from "../useLoaded.ts";
import { openWritingReviews, registerTaskCheckpoint } from "../writing-tasks.ts";

/** Makes an open session known to the window: the task lists lead back to it, and closing waits for it. */
export function useOpenSession(
  session: WritingSession | null,
  {
    onFocus,
    onRemoved,
  }: {
    readonly onFocus: (returnToTab?: number) => void;
    /** The author deleted the task. */
    readonly onRemoved: () => void;
  },
) {
  const { writingTasks } = usePlatform();
  const temporary = useSessionFlag(session, "temporary");
  const busy = useSessionFlag(session, "busy");
  const recorded = useSessionFlag(session, "recorded");
  const focus = useEffectEvent(onFocus);
  const removed = useEffectEvent(onRemoved);

  useEffect(() => {
    if (!session) return;
    const { id } = session.origin;
    const reviews = openWritingReviews(writingTasks);
    reviews.set(id, {
      tabId: session.tabId,
      busy,
      temporary,
      focus: (returnToTab) => focus(returnToTab),
      remove() {
        session.forget();
        removed();
      },
    });
    return () => {
      reviews.delete(id);
    };
  }, [busy, session, temporary, writingTasks]);

  useEffect(() => {
    if (session) return registerTaskCheckpoint(writingTasks, () => session.save());
  }, [session, writingTasks]);

  useEffect(() => {
    if (recorded) announceChange(savedTasks);
  }, [recorded]);
}

const noSession = { getState: () => null, subscribe: () => () => {} };

function useSessionFlag(session: WritingSession | null, flag: "temporary" | "busy" | "recorded") {
  return useStore<unknown, boolean>(session ?? noSession, () => session?.[flag] ?? false);
}
