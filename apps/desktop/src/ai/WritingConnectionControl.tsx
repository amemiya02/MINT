import { type ReactNode, useId } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { settingsSchema } from "../settings/schema.ts";
import { useSettings, useSettingsStore } from "../settings/useSettings.ts";
import { Button } from "../ui/controls.tsx";
import { AgentAccessNotice } from "./AgentAccessNotice.tsx";
import { inlineCompletionFor } from "./inline-completion.ts";
import { RunProblem } from "./RunProblem.tsx";
import { useWritingRun } from "./useWritingRun.ts";
import { writingAttemptBusy } from "./writing-attempt.ts";
import {
  inheritWritingConnection,
  type WritingConnectionSetting,
  writingConnectionChoice,
} from "./writing-connection-choice.ts";
import {
  effectiveWritingRecipient,
  type WritingRecipient,
  writingRecipientChoice,
  writingRecipientLabel,
  writingRecipientShortLabel,
} from "./writing-recipients.ts";

export function WritingConnectionControl({
  setting,
  available,
  none,
}: {
  readonly setting: WritingConnectionSetting;
  readonly available: readonly WritingRecipient[] | null;
  /** Nothing is set up at all. The default connection says so, for every row that follows it. */
  readonly none: boolean;
}) {
  const id = useId();
  const t = useT();
  const store = useSettingsStore();
  const { settings } = useSettings();
  const saved = settings[setting];
  const completion = setting === "inlineCompletionModel";
  const inherited = setting !== "defaultWritingConnection";
  const off = completion && saved === "";
  const recipient =
    !off && available
      ? effectiveWritingRecipient(available, writingConnectionChoice(settings, setting))
      : undefined;
  const chosen = saved && effectiveWritingRecipient(available ?? [], saved);
  const value = chosen ? chosen.id : saved;
  // A task that follows the default connection only says so; the default row owns the
  // permissions and the sample, instead of every row repeating them.
  const follows = inherited && (saved === "" || saved === inheritWritingConnection);
  return (
    <fieldset className="mint-row">
      <legend className="sr-only">{t(settingsSchema[setting].label)}</legend>
      <div className="mint-row-main">
        <label htmlFor={id} className="min-w-0">
          {t(settingsSchema[setting].label)}
        </label>
        <select
          id={id}
          className="mint-field w-56 max-w-[55%]"
          disabled={!available}
          value={value}
          onChange={(event) => void store.set(setting, event.currentTarget.value)}
        >
          <option value="">
            {t(
              completion
                ? "settings.inlineCompletion.off"
                : inherited
                  ? "settings.writingConnection.inherit"
                  : "settings.writingConnection.automatic",
            )}
          </option>
          {completion && (
            <option value={inheritWritingConnection}>
              {t("settings.writingConnection.inherit")}
            </option>
          )}
          {available?.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {/* A model's address is below the list. */}
              {writingRecipientChoice(
                t,
                candidate,
                available,
                candidate.kind === "model" ? candidate.name : undefined,
              )}
            </option>
          ))}
          {saved && saved !== inheritWritingConnection && !chosen && (
            <option value={saved} disabled>
              {t("settings.modelUnavailable")}
            </option>
          )}
        </select>
      </div>
      {completion && <p className="mint-hint">{t("settings.inlineCompletion.hint")}</p>}
      {recipient ? (
        <>
          <ConnectionSample
            key={recipient.id}
            completion={completion}
            recipient={recipient}
            summary={
              <p
                className="mint-hint min-w-0 flex-1 truncate"
                title={writingRecipientLabel(t, recipient)}
              >
                {t("settings.modelRecipient", {
                  address: writingRecipientShortLabel(t, recipient),
                })}
              </p>
            }
          />
          {!follows && recipient.kind === "agent" && (
            <details className="mint-disclosure text-xs text-(--mint-muted)">
              <summary>{t("agent.access")}</summary>
              <AgentAccessNotice access={recipient.access} />
            </details>
          )}
        </>
      ) : (
        !off &&
        available &&
        !(none && follows) && (
          <p className="mint-hint">
            {t(none && !saved ? "settings.writingConnection.none" : "settings.modelUnavailable")}
          </p>
        )
      )}
    </fieldset>
  );
}

/** Where the row sends, with a one-click sample; the sample text is in the button's tooltip. */
function ConnectionSample({
  completion,
  recipient,
  summary,
}: {
  readonly completion: boolean;
  readonly recipient: WritingRecipient;
  readonly summary: ReactNode;
}) {
  const t = useT();
  const platform = usePlatform();
  const { run, state } = useWritingRun();
  const working = writingAttemptBusy(state.status);
  const before = t("settings.writingConnection.completionSample");
  const sample = completion ? before : t("agent.sampleText");

  function start() {
    const complete = inlineCompletionFor(platform.sendModelMessage, recipient);
    void run.start({
      recipient: writingRecipientLabel(t, recipient),
      request: { instruction: t("agent.sampleInstruction"), selectedText: sample },
      async send(request, options) {
        const signal = options?.signal ?? AbortSignal.any([]);
        const text = completion
          ? await complete({ before, after: "", signal })
          : (await recipient.send(request, { signal })).text;
        if (!text?.trim()) throw "invalidReply";
        return { text };
      },
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        {summary}
        <Button
          title={t("settings.writingConnection.sample", { text: sample })}
          className="mint-btn-sm"
          onClick={() => (working ? run.stop() : start())}
        >
          {working && <span className="mint-spinner" />}
          {t(working ? "writing.task.stop" : "models.run")}
        </Button>
      </div>
      {state.status === "complete" ? (
        <p role="status" className="mint-notice mint-prose">
          {state.text}
        </p>
      ) : (
        <RunProblem state={state} />
      )}
    </div>
  );
}
