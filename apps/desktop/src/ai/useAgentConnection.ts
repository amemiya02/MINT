import { useEffect, useEffectEvent, useState } from "react";
import { reasonOf } from "../errors.ts";
import type { MessageKey } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { type AgentAccess, type ExternalAgent, externalAgentSender } from "./external-agent.ts";
import type { WritingOutcome, WritingRun, WritingRunInput } from "./session/writing-run.ts";
import { useAction } from "./useAction.ts";

export type AgentConnection = ReturnType<typeof useAgentConnection>;

/** Choose an installed agent and what it may do, and send to it once the author agreed. */
export function useAgentConnection(onChanged?: (agents: ExternalAgent[]) => void) {
  const { externalAgent: platform } = usePlatform();
  const [agent, setAgent] = useState<ExternalAgent | null>(null);
  const [access, setAccess] = useState<AgentAccess>("readOnly");
  const [saved, setSaved] = useState<ExternalAgent[]>([]);
  const [found, setFound] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const { busy, problem, run } = useAction<MessageKey>();

  function select(next: ExternalAgent | null) {
    setAgent(next);
    setAccess(next?.preferredAccess ?? "readOnly");
  }

  const load = useEffectEvent(() =>
    run(
      async () => {
        const agents = await platform.saved();
        setSaved(agents);
        select(agents[0] ?? null);
      },
      () => "agent.loadFailed",
    ),
  );
  useEffect(() => void load().then(() => setLoaded(true)), []);

  const perform = (operation: () => Promise<void>) =>
    run(operation, (error) =>
      reasonOf(error) === "agentUnavailable" ? "agent.unavailable" : "agent.failed",
    );

  function changeSaved(agents: ExternalAgent[]) {
    setSaved(agents);
    onChanged?.(agents);
  }
  function save(next: ExternalAgent) {
    setAgent(next);
    changeSaved([next, ...saved.filter(({ path }) => path !== next.path)]);
  }

  return {
    agent,
    access,
    setAccess,
    saved,
    loaded,
    found,
    busy,
    error: problem,
    inspect: (path: string) => perform(async () => select(await platform.inspect(path.trim()))),
    discover: () =>
      perform(async () => {
        const paths = await platform.discover();
        setFound(paths);
        // One installation found: show it right away instead of asking for another click.
        const [only] = paths;
        if (paths.length === 1 && only && !agent) select(await platform.inspect(only));
      }),
    forget: ({ path }: ExternalAgent) =>
      perform(async () => {
        await platform.forget(path);
        const remaining = saved.filter((item) => item.path !== path);
        changeSaved(remaining);
        select(remaining[0] ?? null);
      }),
    /** Send to the chosen agent. The run asks for consent first when this access is new. */
    async send(
      run: WritingRun,
      input: Omit<WritingRunInput, "send" | "consent">,
    ): Promise<WritingOutcome | undefined> {
      if (!agent) return;
      const { request } = input;
      let approved = agent.approved.includes(access) ? agent : undefined;
      const outcome = await run.start({
        ...input,
        consent: approved
          ? undefined
          : {
              path: agent.path,
              access,
              expands: agent.approved.length > 0,
              preferences: request.preferences,
            },
        async send(outbound, options) {
          if (!approved) {
            approved = await platform.approve(agent, access);
            save(approved);
          }
          return externalAgentSender(platform, approved, access)(outbound, options);
        },
      });
      if (!outcome || !approved) return outcome;
      if ("failure" in outcome) {
        // The program or its approval changed. Read it again, so the author reviews what is there.
        if (outcome.failure.message === "agent.reviewAgain")
          setAgent(await platform.inspect(agent.path).catch(() => null));
        return outcome;
      }
      const { reply, status } = outcome;
      const proved =
        access !== "taskCopy" ||
        (reply.taskCopy != null && reply.taskCopy !== request.selectedText);
      if (status === "complete")
        save({
          ...approved,
          preferredAccess: access,
          verified: proved ? [...new Set([...approved.verified, access])] : approved.verified,
        });
      return outcome;
    },
  };
}
