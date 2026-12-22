import { createContext, useContext } from "react";
import type { Tab } from "../../tabs/tab-store.ts";
import type { WritingSession } from "../session/writing-session.ts";
import type { WritingConnections } from "../useWritingRecipients.tsx";

export interface ShownSession {
  readonly session: WritingSession;
  /** The tab whose document the task writes in. */
  readonly tab: Tab;
  /** The window's working folder. */
  readonly folder: string | null;
  readonly connections: WritingConnections;
  readonly onSettings: () => void;
}

export const SessionContext = createContext<ShownSession | null>(null);

/** The writing task on screen, for every part of its panel. */
export function useSession(): ShownSession {
  const shown = useContext(SessionContext);
  if (!shown) throw new Error("useSession must be used inside <SessionContext>");
  return shown;
}
