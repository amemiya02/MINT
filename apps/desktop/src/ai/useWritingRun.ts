import { useEffect, useState } from "react";
import { useStore } from "./observable.ts";
import { WritingRun } from "./session/writing-run.ts";

/** A request that belongs to one component and ends with it. */
export function useWritingRun() {
  const [run] = useState(() => new WritingRun());
  useEffect(() => () => run.stop(), [run]);
  return { run, state: useStore(run, (state) => state) };
}
