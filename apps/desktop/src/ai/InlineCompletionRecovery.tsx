import type { MintEditor } from "@mint/editor";
import { useLayoutEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import type { Settings } from "../settings/schema.ts";
import { useSettings, useSettingsStore } from "../settings/useSettings.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import { Icon } from "../ui/Icon.tsx";
import { inlineCompletionFor } from "./inline-completion.ts";
import { isLocalModelEndpoint, isLocalModelOffline } from "./model.ts";
import {
  effectiveWritingRecipient,
  loadWritingRecipients,
  type WritingRecipient,
  writingConnectionChoice,
  writingRecipientLabel,
} from "./writing-recipients.ts";

interface CompletionFailure {
  readonly recipient: WritingRecipient;
  readonly alternatives: readonly WritingRecipient[];
  readonly retry: (alternate: WritingRecipient) => void;
}

function completionChoice(settings: Settings) {
  return settings.inlineCompletionModel
    ? writingConnectionChoice(settings, "inlineCompletionModel")
    : null;
}

export function useInlineWritingCompletion(
  platform: Platform,
  store: TabStore,
  tabId: number | null,
  editor: MintEditor | null,
  settingsOpen: boolean,
) {
  const { settings } = useSettings();
  const settingsStore = useSettingsStore();
  const choice = completionChoice(settings);
  const [failure, setFailure] = useState<CompletionFailure>();
  useLayoutEffect(() => {
    if (!editor || choice === null || settingsOpen) return;
    let attached = true;
    const isCurrent = () =>
      attached &&
      store.getState().activeId === tabId &&
      completionChoice(settingsStore.getSnapshot().settings) === choice;
    const unsubscribe = editor.subscribe(({ type }) => {
      if (type === "change" || type === "selection" || type === "compositionEnd") {
        setFailure(undefined);
      }
    });
    const recipients = loadWritingRecipients(platform, "readOnly");
    editor.setInlineCompletion(async (context) => {
      const { available } = await recipients;
      if (context.signal.aborted || !isCurrent()) return null;
      const recipient = effectiveWritingRecipient(available, choice);
      if (!recipient) return null;
      const send = inlineCompletionFor(platform.sendModelMessage, recipient);
      setFailure(undefined);
      try {
        return await send(context);
      } catch (problem) {
        if (
          !context.signal.aborted &&
          isCurrent() &&
          recipient.kind === "model" &&
          isLocalModelOffline(recipient.endpoint, problem)
        ) {
          const { before, after } = context;
          setFailure({
            recipient,
            alternatives: available.filter(
              (item) => item.kind === "model" && !isLocalModelEndpoint(item.endpoint),
            ),
            retry(alternate) {
              setFailure(undefined);
              if (!isCurrent()) return;
              const retry = inlineCompletionFor(platform.sendModelMessage, alternate);
              editor.focus();
              editor.requestInlineCompletion((next) =>
                isCurrent() && next.before === before && next.after === after
                  ? retry(next)
                  : Promise.resolve(null),
              );
            },
          });
        }
        return null;
      }
    });
    return () => {
      attached = false;
      unsubscribe();
      editor.setInlineCompletion(null);
      setFailure(undefined);
    };
  }, [choice, editor, platform, settingsOpen, settingsStore, store, tabId]);

  return { failure, dismiss: () => setFailure(undefined) };
}

export function InlineCompletionRecovery({
  failure,
  dismiss,
}: {
  readonly failure: CompletionFailure;
  readonly dismiss: () => void;
}) {
  const t = useT();
  const [selected, setSelected] = useState("");
  const alternate = failure.alternatives.find(({ id }) => id === selected);
  return (
    <section
      aria-label={t("settings.inlineCompletion")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-(--mint-line) bg-(--mint-surface) px-4 py-1 text-[13px]"
    >
      <p role="status" className="flex min-w-0 flex-1 basis-64 items-start gap-1.5 wrap-anywhere">
        <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-(--mint-notice-fg)" />
        <span>
          {t("writing.localOffline")} {writingRecipientLabel(t, failure.recipient)}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {failure.alternatives.length > 0 && (
          <>
            <label className="mint-label flex min-w-0 items-center gap-1.5">
              {t("writing.task.retryConnection")}
              <select
                className="mint-field min-h-6 border-(--mint-line) bg-(--mint-bg) py-0 text-xs"
                value={selected}
                onChange={(event) => setSelected(event.currentTarget.value)}
              >
                <option value="">{t("writing.chooseRecipient")}</option>
                {failure.alternatives.map((recipient) => (
                  <option key={recipient.id} value={recipient.id}>
                    {writingRecipientLabel(t, recipient)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="mint-btn mint-btn-primary mint-btn-sm"
              disabled={!alternate}
              onClick={() => alternate && failure.retry(alternate)}
            >
              {t("writing.task.retryOther")}
            </button>
          </>
        )}
        <button type="button" className="mint-icon-btn size-6" onClick={dismiss}>
          <Icon name="close" size={14} />
          <span className="sr-only">{t("settings.close")}</span>
        </button>
      </div>
      {alternate && (
        <p className="mint-hint basis-full">
          {t("settings.modelRecipient", { address: writingRecipientLabel(t, alternate) })}
        </p>
      )}
    </section>
  );
}
