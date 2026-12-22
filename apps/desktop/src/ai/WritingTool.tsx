import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, ErrorNotice, Select, TextArea, TextField, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { listMcpTools, type McpTool, mcpEndpoint } from "./mcp.ts";
import type { ToolQuestion } from "./session/writing-run.ts";
import type { WritingToolRecord } from "./writing-tasks.ts";
import { type ToolArguments, toolArguments, type WritingToolPlan } from "./writing-tool-call.ts";

const effects = ["read", "modify", "send"] as const;
type Effect = (typeof effects)[number];

export function useWritingToolPicker() {
  const { sendMcpRequest: transport } = usePlatform();
  const [address, setAddress] = useState("");
  const [catalog, setCatalog] = useState<{ endpoint: string; tools: readonly McpTool[] } | null>(
    null,
  );
  const [name, setName] = useState("");
  const [effect, setEffect] = useState<Effect | "">("");
  const [argumentsText, setArguments] = useState("");
  const [status, setStatus] = useState<"loading" | "failed" | null>(null);
  const lookup = useRef<AbortController | null>(null);
  useEffect(() => () => lookup.current?.abort(), []);
  let exact: ToolArguments | undefined;
  let endpoint = "";
  try {
    endpoint = mcpEndpoint(address);
    if (argumentsText.trim()) exact = toolArguments(JSON.parse(argumentsText));
  } catch {
    // The invalid fields stay editable and no external request is issued.
  }
  const tool = catalog?.tools.find((tool) => tool.name === name);
  const invalidArgs = !!argumentsText.trim() && !exact;
  const plan: WritingToolPlan | undefined =
    tool && effect && catalog?.endpoint === endpoint && !invalidArgs
      ? { endpoint, tool, effect, exact }
      : undefined;

  function clear() {
    setName("");
    setEffect("");
    setArguments("");
  }
  function changeAddress(value: string) {
    lookup.current?.abort();
    setAddress(value);
    setCatalog(null);
    setStatus(null);
    clear();
  }
  async function discover() {
    if (!transport || !endpoint || status === "loading") return;
    clear();
    setCatalog(null);
    const controller = new AbortController();
    lookup.current = controller;
    setStatus("loading");
    try {
      const tools = await listMcpTools(transport, endpoint, controller.signal);
      if (!controller.signal.aborted) {
        setStatus(null);
        setCatalog({ endpoint, tools });
      }
    } catch {
      if (!controller.signal.aborted) setStatus("failed");
    }
  }

  return {
    address,
    endpoint,
    catalog,
    name,
    effect,
    argumentsText,
    status,
    tool,
    invalidArgs,
    plan,
    incomplete: !!name && !plan,
    changeAddress,
    discover,
    clear,
    setEffect,
    setArguments,
    changeTool(value: string) {
      clear();
      setName(value);
    },
  };
}

export function WritingToolPicker({
  picker,
}: {
  readonly picker: ReturnType<typeof useWritingToolPicker>;
}) {
  const t = useT();
  return (
    <div className="mint-panel space-y-2 text-[12.5px]">
      <details className="mint-disclosure open:space-y-2">
        <summary>
          {picker.plan ? t("mcp.selected", { name: picker.plan.tool.name }) : t("mcp.tools")}
        </summary>
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            label={t("mcp.endpoint")}
            className="flex-1 basis-44"
            autoComplete="off"
            spellCheck={false}
            value={picker.address}
            onChange={picker.changeAddress}
          />
          <Button
            icon="search"
            disabled={!picker.endpoint || picker.status === "loading"}
            onClick={() => void picker.discover()}
          >
            {t("mcp.find")}
          </Button>
        </div>
        {picker.status === "loading" && <Working message="mcp.loading" />}
        {picker.status === "failed" && <ErrorNotice message="mcp.discoveryFailed" />}
        {picker.catalog && (
          <Select
            label={t("mcp.tool")}
            value={picker.name}
            onChange={picker.changeTool}
            none={t("mcp.none")}
          >
            {picker.catalog.tools.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </Select>
        )}
        {picker.tool && (
          <>
            {picker.tool.description && (
              <p className="mint-hint wrap-anywhere">{picker.tool.description}</p>
            )}
            <details className="mint-disclosure">
              <summary>{t("mcp.schema")}</summary>
              <pre className={`${argumentsClass} max-h-32`}>
                {JSON.stringify(picker.tool.inputSchema, null, 2)}
              </pre>
            </details>
            <Select
              label={t("mcp.effect")}
              value={picker.effect}
              onChange={(value) => picker.setEffect(value as Effect | "")}
              none={t("mcp.chooseEffect")}
            >
              {effects.map((effect) => (
                <option key={effect} value={effect}>
                  {t(`mcp.effect.${effect}`)}
                </option>
              ))}
            </Select>
            <TextArea
              label={t("mcp.arguments")}
              controlClass="w-full font-(family-name:--mint-font-code) text-xs"
              rows={2}
              value={picker.argumentsText}
              onChange={picker.setArguments}
            />
            {picker.invalidArgs && <ErrorNotice message="mcp.invalidArguments" />}
            <p className="mint-hint">{t("mcp.scope")}</p>
            <p className="mint-hint">{t("mcp.data")}</p>
          </>
        )}
      </details>
      {picker.plan && (
        <div className="space-y-1 border-t border-(--mint-line) pt-2 wrap-anywhere">
          <p className="font-medium">{t(`mcp.effect.${picker.plan.effect}`)}</p>
          <p className="mint-hint">{picker.plan.endpoint}</p>
          {picker.plan.exact && <Arguments value={JSON.stringify(picker.plan.exact, null, 2)} />}
        </div>
      )}
    </div>
  );
}

// A translucent well, so arguments read the same on a tinted panel and on a white card.
const argumentsClass = "mint-pre mint-scroll";

function Arguments({ value }: { readonly value: string }) {
  return <pre className={`${argumentsClass} max-h-36`}>{value}</pre>;
}

export function WritingToolNotice({ pending }: { readonly pending: ToolQuestion }) {
  const t = useT();
  return (
    <fieldset className="mint-card space-y-1.5 text-[12.5px] wrap-anywhere">
      <legend className="mint-legend">
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-(--mint-notice-bg) text-(--mint-notice-fg)">
          <Icon name="shield" size={13} />
        </span>
        {t("mcp.approval")}
      </legend>
      <p className="text-[13px] font-medium">{t(`mcp.effect.${pending.effect}`)}</p>
      <p className="font-(family-name:--mint-font-code) text-xs">{pending.name}</p>
      {pending.tool.description && <p className="mint-hint">{pending.tool.description}</p>}
      <p className="mint-hint">{pending.endpoint}</p>
      <Arguments value={JSON.stringify(pending.args, null, 2)} />
      <p>{t("mcp.resultRecipient", { recipient: pending.recipient })}</p>
      <div className="flex flex-wrap gap-2 pt-1.5">
        <Button onClick={() => pending.decide(false)}>{t("mcp.deny")}</Button>
        <Button className="mint-btn-primary" onClick={() => pending.decide(true)}>
          {t("mcp.allow")}
        </Button>
      </div>
    </fieldset>
  );
}

export function WritingToolOutcome({ outcome }: { readonly outcome?: WritingToolRecord | null }) {
  const t = useT();
  return (
    outcome && (
      <details className="mint-disclosure text-[12.5px] wrap-anywhere">
        <summary>
          <span role="status">
            {t(`mcp.status.${outcome.status}`, { name: outcome.name, endpoint: outcome.endpoint })}
          </span>
        </summary>
        <p className="mint-hint">{t(`mcp.effect.${outcome.effect}`)}</p>
        {outcome.arguments && <Arguments value={outcome.arguments} />}
      </details>
    )
  );
}
