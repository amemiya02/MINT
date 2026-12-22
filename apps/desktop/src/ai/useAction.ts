import { useState } from "react";

/** Runs one action of the author at a time, and knows what went wrong with the last one. */
export function useAction<Problem = true>() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  return {
    busy,
    problem,
    setProblem,
    async run(action: () => Promise<void>, explain: (error: unknown) => Problem) {
      if (busy) return;
      setBusy(true);
      setProblem(null);
      try {
        await action();
      } catch (error) {
        setProblem(() => explain(error));
      } finally {
        setBusy(false);
      }
    },
  };
}
