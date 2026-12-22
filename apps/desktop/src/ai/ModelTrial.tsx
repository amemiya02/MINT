import { type FormEvent, useId, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, Checkbox, Select, TextArea, TextField } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { modelEndpoint, modelWritingSender, type SavedModelConnection } from "./model.ts";
import { useAction } from "./useAction.ts";
import { useWritingRun } from "./useWritingRun.ts";
import { StopWritingButton } from "./WritingRunControls.tsx";
import { writingAttemptBusy } from "./writing-attempt.ts";
import { replacementFromReply } from "./writing-sender.ts";

const presets = {
  custom: { label: "models.custom", address: "" },
  openai: { label: "models.openai", address: "https://api.openai.com/v1" },
  deepseek: { label: "models.deepseek", address: "https://api.deepseek.com" },
  ollama: { label: "models.ollama", address: "http://127.0.0.1:11434/v1" },
} as const;
type Preset = keyof typeof presets;

const retentionPolicies: Readonly<
  Record<string, { message: MessageKey; url: string } | undefined>
> = {
  "https://api.openai.com": {
    message: "models.retention.openai",
    url: "https://developers.openai.com/api/docs/guides/your-data",
  },
  "https://api.deepseek.com": {
    message: "models.retention.deepseek",
    url: "https://api-docs.deepseek.com/guides/kv_cache/",
  },
  "http://127.0.0.1:11434": {
    message: "models.retention.ollama",
    url: "https://docs.ollama.com/faq",
  },
};

/** Send a sample to a model service, and keep the service as a connection. */
export function ModelTrial({
  connection,
  onSaved,
  onDisconnected,
}: {
  readonly connection?: SavedModelConnection;
  readonly onSaved?: (connection: SavedModelConnection) => void;
  readonly onDisconnected?: () => void;
}) {
  const t = useT();
  const platform = usePlatform();
  const [preset, setPreset] = useState<Preset>("custom");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [trialClearedKey, setTrialClearedKey] = useState(false);
  const [stream, setStream] = useState(true);
  const { run, state } = useWritingRun();
  const storing = useAction<MessageKey>();
  const [reply, setReply] = useState<Awaited<ReturnType<typeof platform.sendModelMessage>>>();
  const replacement = reply && replacementFromReply(reply)?.trim();
  const failure = state.status === "stopped" ? null : state.failure;
  const error = storing.problem ?? (failure && failureMessage(failure.reason));
  const sampling = writingAttemptBusy(state.status);
  const busy = sampling || storing.busy;
  const sample = t("models.sample");
  const addressHintId = useId();
  const keyHintId = useId();
  let endpoint = "";
  try {
    endpoint = modelEndpoint(connection?.address ?? address);
  } catch {
    // The action stays disabled until the service address is valid.
  }
  const retention = endpoint ? retentionPolicies[new URL(endpoint).origin] : undefined;

  function clearResult() {
    run.reset();
    setReply(undefined);
    storing.setProblem(null);
  }

  const canRun = !!endpoint && (!!connection || !!model.trim());
  const needsKeyToSave = trialClearedKey && !apiKey.trim();
  const canSave = canRun && !!name.trim() && !needsKeyToSave;
  const capabilities = [
    ["conversation", !!reply],
    ["streaming", !!reply?.streamed],
    ["proposedEdit", !!replacement],
  ] as const;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canRun) return;
    clearResult();
    if (apiKey.trim()) setTrialClearedKey(true);
    setApiKey("");
    const send = modelWritingSender(
      platform.sendModelMessage,
      connection ? { id: connection.id } : { address, model },
      { apiKey },
    );
    let answer: typeof reply;
    const outcome = await run.start({
      recipient: endpoint,
      endpoint,
      request: { instruction: sample },
      async send(request, { onDelta, ...options } = {}) {
        answer = await send(request, stream ? { ...options, onDelta } : options);
        return answer;
      },
    });
    if (outcome && "reply" in outcome) setReply(answer);
  }

  async function store(action: () => Promise<void>) {
    if (busy) return;
    run.reset();
    await storing.run(action, failureMessage);
  }

  const save = (lifetime: SavedModelConnection["lifetime"]) =>
    store(async () => {
      const saved = await platform
        .saveModelConnection({ name, address, model, apiKey, lifetime })
        .catch((error) => {
          throw error === "credentialStoreUnavailable" ? "cannotRemember" : error;
        });
      setName("");
      setApiKey("");
      setTrialClearedKey(false);
      onSaved?.(saved);
    });

  const disconnect = (id: string) =>
    store(async () => {
      await platform.disconnectModelConnection(id);
      onDisconnected?.();
    });

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3 text-[13px]">
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        {!connection && (
          <>
            <Select
              label={t("models.service")}
              value={preset}
              onChange={(value) => {
                const selected = value as Preset;
                setPreset(selected);
                setAddress(presets[selected].address);
                setModel("");
                setApiKey("");
                setTrialClearedKey(false);
                clearResult();
              }}
            >
              {Object.entries(presets).map(([id, { label }]) => (
                <option key={id} value={id}>
                  {t(label)}
                </option>
              ))}
            </Select>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <TextField
                  label={t("models.address")}
                  type="url"
                  aria-describedby={addressHintId}
                  aria-invalid={Boolean(address && !endpoint)}
                  autoComplete="off"
                  spellCheck={false}
                  value={address}
                  onChange={(value) => {
                    setAddress(value);
                    setApiKey("");
                    setTrialClearedKey(false);
                    clearResult();
                  }}
                />
                <p id={addressHintId} className="mint-hint">
                  {t(address && !endpoint ? "models.error.address" : "models.addressHint")}
                </p>
              </div>
              <TextField
                label={t("models.model")}
                autoComplete="off"
                spellCheck={false}
                value={model}
                onChange={(value) => {
                  setModel(value);
                  clearResult();
                }}
              />
              <div className="flex min-w-0 flex-col gap-1">
                <TextField
                  label={t("models.key")}
                  type="password"
                  autoComplete="off"
                  aria-describedby={keyHintId}
                  value={apiKey}
                  onChange={setApiKey}
                />
                <p id={keyHintId} className="mint-hint">
                  {t(needsKeyToSave ? "models.reenterKey" : "models.keyHint")}
                </p>
              </div>
              <TextField
                label={t("models.name")}
                autoComplete="off"
                value={name}
                onChange={setName}
              />
            </div>
          </>
        )}
        <TextArea
          label={t("models.prompt")}
          readOnly
          rows={connection ? 2 : 3}
          controlClass="w-full mint-scroll"
          value={sample}
        />
        <Checkbox
          className="self-start"
          checked={stream}
          onChange={(checked) => {
            setStream(checked);
            clearResult();
          }}
          label={t("models.requestStreaming")}
        />
        {endpoint && (
          <>
            <p className="mint-hint">{t("models.recipient", { endpoint })}</p>
            <details className="mint-disclosure">
              <summary>{t("models.retention")}</summary>
              <div className="flex flex-col items-start gap-1 ps-4.5">
                <p className="mint-hint">{t(retention?.message ?? "models.retention.custom")}</p>
                {retention && (
                  <button
                    type="button"
                    className="mint-link inline-flex items-center gap-1"
                    onClick={() => void platform.openExternal(retention.url)}
                  >
                    {t("models.retention.policy")}
                    <Icon name="external" size={12} />
                  </button>
                )}
              </div>
            </details>
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={!canRun}
            className={connection ? "mint-btn" : "mint-btn mint-btn-primary"}
          >
            {sampling && <span className="mint-spinner" />}
            {t(sampling ? "models.running" : "models.run")}
          </button>
          {connection ? (
            <Button
              onClick={() => void disconnect(connection.id)}
              className="mint-btn-danger ms-auto"
            >
              {t("models.disconnect")}
            </Button>
          ) : (
            <>
              <Button disabled={!canSave} onClick={() => save("persistent")}>
                {t("models.remember")}
              </Button>
              <Button disabled={!canSave} onClick={() => save("session")}>
                {t("models.session")}
              </Button>
            </>
          )}
        </div>
      </fieldset>
      {sampling && <StopWritingButton onStop={() => run.stop()} />}
      {error && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t(error, { status: String(failure?.reason) })}
        </p>
      )}
      <div
        aria-live="polite"
        aria-busy={sampling}
        hidden={!reply && !state.text}
        className="mint-panel"
      >
        <p className="mint-label mb-1">
          {t(error || state.status === "stopped" ? "models.partial" : "models.reply")}
        </p>
        <p className="mint-prose mint-scroll max-h-48 overflow-auto">
          {replacement || (reply?.text ?? state.text)}
        </p>
      </div>
      <ul aria-label={t("models.capabilities")} className="flex flex-wrap gap-1.5">
        {capabilities.map(([capability, verified]) => (
          <li key={capability} className={`mint-badge ${verified ? "mint-badge-success" : ""}`}>
            {t(`models.${capability}`, {
              state: t(verified ? "models.verified" : "models.unverified"),
            })}
          </li>
        ))}
        <li className="mint-badge">{t("models.multiFile", { state: t("models.unavailable") })}</li>
      </ul>
    </form>
  );
}

const failures: Readonly<Record<string, MessageKey | undefined>> = {
  credentialStoreUnavailable: "models.error.credentialStore",
  cannotRemember: "models.error.remember",
  credentialMissing: "models.error.credentialMissing",
  connectionMissing: "models.error.connectionMissing",
  connectionsUnavailable: "models.error.connections",
  401: "models.error.key",
  403: "models.error.key",
  invalidKey: "models.error.key",
  404: "models.error.notFound",
  429: "models.error.rateLimit",
  limit: "models.error.rateLimit",
  invalidAddress: "models.error.address",
  invalidReply: "models.error.reply",
  interrupted: "models.error.interrupted",
  timeout: "models.error.timeout",
  413: "models.error.capacity",
  materialCapacity: "models.error.capacity",
};

function failureMessage(error: unknown): MessageKey {
  return (
    failures[String(error)] ??
    (typeof error === "number" ? "models.error.http" : "models.error.network")
  );
}
