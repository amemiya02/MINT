import type { MintEditor } from "@mint/editor";
import { useLayoutEffect, useState } from "react";
import type { Platform } from "../platform/platform.ts";
import type { Settings } from "../settings/schema.ts";
import { useSettings, useSettingsStore } from "../settings/useSettings.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import type { CompletionFailure } from "./inline-completion.ts";
import { writingConnectionChoice } from "./writing-connection-choice.ts";

function completionChoice(settings: Settings) {
  return settings.inlineCompletionModel
    ? writingConnectionChoice(settings, "inlineCompletionModel")
    : null;
}

/** Offer completions in the active editor. Their code loads only once a connection is chosen for them. */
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
    let stop: (() => void) | undefined;
    const loaded = import("./inline-completion.ts").then(({ completeInline }) => {
      if (!attached) return null;
      const completion = completeInline(editor, {
        platform,
        choice,
        isCurrent: () =>
          attached &&
          store.getState().activeId === tabId &&
          completionChoice(settingsStore.getSnapshot().settings) === choice,
        onFailure: setFailure,
      });
      stop = completion.stop;
      return completion.request;
    });
    // Attached before its code is there: a word typed meanwhile gets its continuation too.
    editor.setInlineCompletion(async (context) => (await loaded)?.(context) ?? null);
    return () => {
      attached = false;
      stop?.();
      editor.setInlineCompletion(null);
    };
  }, [choice, editor, platform, settingsOpen, settingsStore, store, tabId]);

  return { failure, dismiss: () => setFailure(undefined) };
}
