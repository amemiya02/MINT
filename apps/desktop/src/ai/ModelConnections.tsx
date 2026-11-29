import { type FormEvent, useEffect, useId, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";
import { ConnectionSection } from "./ConnectionSection.tsx";
import { modelEndpoint, modelWritingSender, type SavedModelConnection } from "./model.ts";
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

const labelClass = "flex min-w-0 flex-col gap-1";
export function useModelConnections(platform: Platform) {
  const [connections, setConnections] = useState<readonly SavedModelConnection[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void platform.listModelConnections().then(
      (saved) => {
        if (active) setConnections(saved);
      },
      () => {
        if (active) {
          setLoadFailed(true);
          setConnections([]);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [platform]);
  return {
    connections,
    loadFailed,
    add: (saved: SavedModelConnection) =>
      setConnections((previous) => [...(previous ?? []), saved]),
    remove: (id: string) =>
      setConnections((previous) => previous?.filter((item) => item.id !== id) ?? []),
  };
}

export function ModelConnections({
  platform,
  models: { connections, loadFailed, add, remove },
}: {
  readonly platform: Platform;
  readonly models: ReturnType<typeof useModelConnections>;
}) {
  const t = useT();
  return (
    <ConnectionSection title={t("models.title")} icon="plug">
      {loadFailed && (
        <p role="alert" className="mint-notice mint-notice-error mb-3">
          {t("models.error.connections")}
        </p>
      )}
      {connections && <ModelTrial platform={platform} onSaved={add} />}
      {connections?.map((connection) => (
        <section
          key={connection.id}
          aria-label={connection.name}
          className="mt-3.5 flex flex-col gap-2.5 border-t border-(--mint-line) pt-3.5"
        >
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 wrap-anywhere">
            <h3 className="text-[13px] font-medium">{connection.name}</h3>
            <p className="mint-badge self-center">
              {t(connection.lifetime === "session" ? "models.session" : "models.remembered")}
            </p>
            <p className="mint-hint w-full font-(family-name:--mint-font-code) text-[11.5px]">
              {connection.address}
            </p>
            {connection.keySuffix !== null && (
              <p className="mint-hint font-(family-name:--mint-font-code) text-[11.5px]">
                ••••{connection.keySuffix}
              </p>
            )}
          </div>
          <ModelTrial
            platform={platform}
            connection={connection}
            onDisconnected={() => remove(connection.id)}
          />
        </section>
      ))}
    </ConnectionSection>
  );
}

interface TrialResult {
  readonly text: string;
  readonly streamed: boolean;
  readonly proposedEdit: boolean;
}

function ModelTrial({
  platform,
  connection,
  onSaved,
  onDisconnected,
}: {
  readonly platform: Platform;
  readonly connection?: SavedModelConnection;
  readonly onSaved?: (connection: SavedModelConnection) => void;
  readonly onDisconnected?: () => void;
}) {
  const t = useT();
  const [preset, setPreset] = useState<Preset>("custom");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [trialClearedKey, setTrialClearedKey] = useState(false);
  const [stream, setStream] = useState(true);
  const [activity, setActivity] = useState<"sample" | "storage" | null>(null);
  const [partial, setPartial] = useState("");
  const [result, setResult] = useState<TrialResult | null>(null);
  const [error, setError] = useState("");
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
    setPartial("");
    setResult(null);
    setError("");
  }

  const canRun = !!endpoint && (!!connection || !!model.trim());
  const needsKeyToSave = trialClearedKey && !apiKey.trim();
  const canSave = canRun && !!name.trim() && !needsKeyToSave;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activity || !canRun) return;
    clearResult();
    setActivity("sample");
    if (apiKey.trim()) setTrialClearedKey(true);
    setApiKey("");
    try {
      const send = modelWritingSender(
        platform.sendModelMessage,
        connection ? { id: connection.id } : { address, model },
        {
          apiKey,
          onDelta: stream ? (text) => setPartial((previous) => previous + text) : undefined,
        },
      );
      const reply = await send({ instruction: sample });
      const replacement = replacementFromReply(reply)?.trim();
      setResult({
        text: replacement || reply.text,
        streamed: reply.streamed,
        proposedEdit: !!replacement,
      });
    } catch (error) {
      setError(
        t(failureMessage(error), { status: typeof error === "number" ? String(error) : "" }),
      );
    } finally {
      setActivity(null);
    }
  }

  async function save(lifetime: SavedModelConnection["lifetime"]) {
    if (activity || !canSave) return;
    setActivity("storage");
    setError("");
    try {
      const saved = await platform.saveModelConnection({ name, address, model, apiKey, lifetime });
      setName("");
      setApiKey("");
      setTrialClearedKey(false);
      onSaved?.(saved);
    } catch (error) {
      setError(
        t(error === "credentialStoreUnavailable" ? "models.error.remember" : failureMessage(error)),
      );
    } finally {
      setActivity(null);
    }
  }

  async function disconnect() {
    if (activity || !connection) return;
    setActivity("storage");
    setError("");
    try {
      await platform.disconnectModelConnection(connection.id);
      onDisconnected?.();
    } catch (error) {
      setError(t(failureMessage(error)));
    } finally {
      setActivity(null);
    }
  }

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3 text-[13px]">
      <fieldset disabled={activity !== null} className="flex min-w-0 flex-col gap-3">
        {!connection && (
          <>
            <label className={labelClass}>
              <span className="mint-label">{t("models.service")}</span>
              <select
                className="mint-field w-full"
                value={preset}
                onChange={(event) => {
                  const selected = event.target.value as Preset;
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
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <label className={labelClass}>
                  <span className="mint-label">{t("models.address")}</span>
                  <input
                    type="url"
                    aria-describedby={addressHintId}
                    aria-invalid={Boolean(address && !endpoint)}
                    className="mint-field w-full"
                    autoComplete="off"
                    spellCheck={false}
                    value={address}
                    onChange={(event) => {
                      setAddress(event.target.value);
                      setApiKey("");
                      setTrialClearedKey(false);
                      clearResult();
                    }}
                  />
                </label>
                <p id={addressHintId} className="mint-hint">
                  {t(address && !endpoint ? "models.error.address" : "models.addressHint")}
                </p>
              </div>
              <label className={labelClass}>
                <span className="mint-label">{t("models.model")}</span>
                <input
                  className="mint-field w-full"
                  autoComplete="off"
                  spellCheck={false}
                  value={model}
                  onChange={(event) => {
                    setModel(event.target.value);
                    clearResult();
                  }}
                />
              </label>
              <div className="flex min-w-0 flex-col gap-1">
                <label className={labelClass}>
                  <span className="mint-label">{t("models.key")}</span>
                  <input
                    type="password"
                    className="mint-field w-full"
                    autoComplete="off"
                    aria-describedby={keyHintId}
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                  />
                </label>
                <p id={keyHintId} className="mint-hint">
                  {t(needsKeyToSave ? "models.reenterKey" : "models.keyHint")}
                </p>
              </div>
              <label className={labelClass}>
                <span className="mint-label">{t("models.name")}</span>
                <input
                  className="mint-field w-full"
                  autoComplete="off"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
            </div>
          </>
        )}
        <label className={labelClass}>
          <span className="mint-label">{t("models.prompt")}</span>
          <textarea
            readOnly
            rows={connection ? 2 : 3}
            className={`mint-field w-full mint-scroll`}
            value={sample}
          />
        </label>
        <label className="flex items-center gap-2 self-start">
          <input
            type="checkbox"
            className="mint-check"
            checked={stream}
            onChange={(event) => {
              setStream(event.target.checked);
              clearResult();
            }}
          />
          {t("models.requestStreaming")}
        </label>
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
            {activity === "sample" && <span className="mint-spinner" />}
            {t(activity === "sample" ? "models.running" : "models.run")}
          </button>
          {connection ? (
            <button type="button" onClick={disconnect} className="mint-btn mint-btn-danger ms-auto">
              {t("models.disconnect")}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={!canSave}
                onClick={() => save("persistent")}
                className="mint-btn"
              >
                {t("models.remember")}
              </button>
              <button
                type="button"
                disabled={!canSave}
                onClick={() => save("session")}
                className="mint-btn"
              >
                {t("models.session")}
              </button>
            </>
          )}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="mint-notice mint-notice-error">
          {error}
        </p>
      )}
      <div
        aria-live="polite"
        aria-busy={activity === "sample"}
        hidden={!result && !partial}
        className="mint-panel"
      >
        <p className="mint-label mb-1">{t(error ? "models.partial" : "models.reply")}</p>
        <p className="mint-prose mint-scroll max-h-48 overflow-auto">{result?.text ?? partial}</p>
      </div>
      <ul aria-label={t("models.capabilities")} className="flex flex-wrap gap-1.5">
        <li className={badge(!!result)}>
          {t("models.conversation", { state: t(result ? "models.verified" : "models.unverified") })}
        </li>
        <li className={badge(!!result?.streamed)}>
          {t("models.streaming", {
            state: t(result?.streamed ? "models.verified" : "models.unverified"),
          })}
        </li>
        <li className={badge(!!result?.proposedEdit)}>
          {t("models.proposedEdit", {
            state: t(result?.proposedEdit ? "models.verified" : "models.unverified"),
          })}
        </li>
        <li className={badge(false)}>
          {t("models.multiFile", { state: t("models.unavailable") })}
        </li>
      </ul>
    </form>
  );
}

function badge(verified: boolean) {
  return verified ? "mint-badge mint-badge-success" : "mint-badge";
}

function failureMessage(error: unknown): MessageKey {
  if (error === "credentialStoreUnavailable") return "models.error.credentialStore";
  if (error === "credentialMissing") return "models.error.credentialMissing";
  if (error === "connectionMissing") return "models.error.connectionMissing";
  if (error === "connectionsUnavailable") return "models.error.connections";
  switch (error) {
    case 401:
    case 403:
    case "invalidKey":
      return "models.error.key";
    case 404:
      return "models.error.notFound";
    case 429:
    case "limit":
      return "models.error.rateLimit";
    case "invalidAddress":
      return "models.error.address";
    case "invalidReply":
      return "models.error.reply";
    case "interrupted":
      return "models.error.interrupted";
    case "timeout":
      return "models.error.timeout";
    case 413:
    case "materialCapacity":
      return "models.error.capacity";
    default:
      return typeof error === "number" ? "models.error.http" : "models.error.network";
  }
}
