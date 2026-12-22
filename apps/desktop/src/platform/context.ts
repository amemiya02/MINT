import { createContext, useContext } from "react";
import type { Platform } from "./platform.ts";

export const PlatformContext = createContext<Platform | null>(null);

/** What the window uses to reach files, dialogs, models and Agents. */
export function usePlatform(): Platform {
  const platform = useContext(PlatformContext);
  if (!platform) throw new Error("usePlatform must be used inside <PlatformContext>");
  return platform;
}
