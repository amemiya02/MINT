import { type Ref, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Button, Select, TextField } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { AgentAccessNotice } from "./AgentAccessNotice.tsx";
import type { AgentAccess } from "./external-agent.ts";
import type { AgentConnection } from "./useAgentConnection.ts";

const pathClass = "font-(family-name:--mint-font-code) text-xs";

/** Find an installed agent, or name its executable. */
export function AgentConnectionForm({
  connection,
  onChange,
  first,
}: {
  readonly connection: AgentConnection;
  /** Another agent is about to be chosen. */
  readonly onChange?: () => void;
  readonly first?: Ref<HTMLButtonElement>;
}) {
  const t = useT();
  const { agent, saved, found, busy } = connection;
  const [path, setPath] = useState("");

  function inspect(candidate: string) {
    onChange?.();
    void connection.inspect(candidate);
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={first}
          disabled={busy}
          icon="search"
          onClick={() => {
            if (!agent) onChange?.();
            void connection.discover();
          }}
        >
          {t("agent.discover")}
        </Button>
        {agent && saved.some((item) => item.path === agent.path) && (
          <Button
            disabled={busy}
            className="mint-btn-danger ms-auto"
            onClick={() => void connection.forget(agent)}
          >
            {t("agent.forget")}
          </Button>
        )}
      </div>
      {(found || saved.length > 0) && (
        <div className="flex flex-col items-start gap-1">
          {found?.length === 0 && <p className="mint-hint">{t("agent.noneFound")}</p>}
          {[...new Set([...saved.map((item) => item.path), ...(found ?? [])])].map((candidate) => (
            <Button
              key={candidate}
              disabled={busy}
              aria-pressed={agent?.path === candidate}
              className={`mint-btn-wrap max-w-full shrink justify-start break-all aria-pressed:border-transparent aria-pressed:bg-(--mint-accent-soft) ${pathClass}`}
              onClick={() => inspect(candidate)}
            >
              <Icon name="terminal" size={14} className="shrink-0 text-(--mint-muted)" />
              {candidate}
            </Button>
          ))}
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) inspect(path);
        }}
      >
        <TextField
          label={t("agent.executable")}
          className="min-w-40 flex-1"
          controlClass="w-full font-(family-name:--mint-font-code) text-xs"
          spellCheck={false}
          value={path}
          onChange={setPath}
        />
        <Button type="submit" disabled={busy || !path.trim()}>
          {t("agent.inspect")}
        </Button>
      </form>
    </>
  );
}

/** What the chosen agent may do, said in full before anything is sent. */
export function AgentPermissions({
  connection,
  onChange,
}: {
  readonly connection: AgentConnection;
  readonly onChange?: () => void;
}) {
  const t = useT();
  const { agent, access, setAccess, busy } = connection;
  return (
    <>
      <Select
        label={t("agent.access")}
        value={access}
        disabled={busy}
        onChange={(value) => {
          onChange?.();
          setAccess(value as AgentAccess);
        }}
      >
        <option value="readOnly">{t("agent.readOnly")}</option>
        {(agent?.supportsTaskCopy || access === "taskCopy") && (
          <option value="taskCopy">{t("agent.taskCopy")}</option>
        )}
        <option value="configured">{t("agent.configured")}</option>
      </Select>
      <div className="mint-notice mint-notice-warn flex items-start gap-2 text-xs">
        <Icon name="alert" size={14} className="mt-0.5 shrink-0" />
        <AgentAccessNotice access={access} />
      </div>
    </>
  );
}

/** Whether this permission has worked before, and what it cannot do. */
export function AgentCapabilities({ connection }: { readonly connection: AgentConnection }) {
  const t = useT();
  const { agent, access } = connection;
  const copy = access === "taskCopy";
  const verified = !!agent?.verified.includes(access);
  return (
    <>
      <p className={`mint-badge self-start ${verified ? "mint-badge-success" : ""}`}>
        {verified && <Icon name="check" size={11} />}
        {t(
          copy
            ? verified
              ? "agent.taskCopyVerified"
              : "agent.taskCopyUnverified"
            : verified
              ? "agent.verified"
              : "agent.unverified",
        )}
      </p>
      <p className="mint-hint">{t(copy ? "agent.taskCopyFolder" : "agent.unsupported")}</p>
    </>
  );
}
