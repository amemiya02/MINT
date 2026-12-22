import { useT } from "../i18n/index.ts";
import type { AgentAccess } from "./external-agent.ts";

/** What an external agent may do with this permission, and what it does with the text it receives. */
export function AgentAccessNotice({
  access,
  compact,
}: {
  readonly access: AgentAccess;
  readonly compact?: boolean;
}) {
  const t = useT();
  const copy = access === "taskCopy";
  const reach = `${t("agent.processAccess")} ${t(`agent.${access}Access`)}`;
  const tools = t(copy ? "agent.taskCopyTools" : "agent.tools");
  const login = t(copy ? "agent.taskCopyLogin" : "agent.usesLogin");
  if (compact)
    return <p className="mint-notice mint-notice-warn text-xs">{`${reach} ${tools} ${login}`}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs leading-normal">
      <p className="font-medium">{reach}</p>
      <p>{tools}</p>
      <p>{login}</p>
      <p>{t("agent.retention")}</p>
    </div>
  );
}
