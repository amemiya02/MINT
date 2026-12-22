import { useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, ErrorNotice, Select, TextArea, TextField } from "../ui/controls.tsx";
import { useAction } from "./useAction.ts";
import { announceChange, useLoaded, watchChanges } from "./useLoaded.ts";
import {
  type AppliedWritingPreference,
  preferenceKey,
  readWritingPreferences,
  resolveWritingPreferences,
  saveWritingPreference,
  type WritingPreference,
  type WritingPreferenceScope,
  writingPreferencesFile,
} from "./writing-preferences.ts";

const noTaskPreferences: readonly WritingPreference[] = [];

export function useWritingPreferences(folder: string | null, initial = noTaskPreferences) {
  const platform = usePlatform();
  const { value: saved, failed } = useLoaded(
    () => platform.readAppData(writingPreferencesFile).then(readWritingPreferences),
    [platform],
    watchChanges(writingPreferencesFile, true),
  );
  /** The list without a preference that is being saved. No message goes out with it. */
  const [outdated, setOutdated] = useState<typeof saved>();
  const [task, setTask] = useState(initial);
  const applied = resolveWritingPreferences(failed ? [] : (saved ?? []), folder, task);
  return {
    folder,
    task,
    request: applied.length ? applied : undefined,
    available: failed || (!!saved && saved !== outdated),
    loadFailed: failed,
    applied,
    async remember(scope: WritingPreferenceScope, preference: WritingPreference) {
      const key = preferenceKey(preference.topic);
      if (scope === "task") {
        setTask((current) => [
          ...current.filter(({ topic }) => preferenceKey(topic) !== key),
          preference,
        ]);
        return;
      }
      setOutdated(saved);
      try {
        await saveWritingPreference(platform, {
          ...preference,
          key,
          folder: scope === "folder" ? folder : null,
        });
        announceChange(writingPreferencesFile);
      } catch (error) {
        setOutdated(undefined);
        throw error;
      }
    },
  };
}

export function AppliedWritingPreferences({
  preferences,
}: {
  readonly preferences: readonly AppliedWritingPreference[];
}) {
  const t = useT();
  if (!preferences.length) return null;
  return (
    <ul className="space-y-1.5 text-[12.5px]">
      {preferences.map(({ topic, guidance, scope }) => (
        <li key={preferenceKey(topic)} className="wrap-anywhere">
          <span className="font-medium">{topic}</span>
          <span className="text-(--mint-muted)"> · {t(`writing.preference.${scope}`)}</span>
          <p className="whitespace-pre-wrap text-(--mint-muted)">{guidance}</p>
        </li>
      ))}
    </ul>
  );
}

export function WritingPreferences({
  preferences,
  correction,
}: {
  readonly preferences: ReturnType<typeof useWritingPreferences>;
  readonly correction?: string;
}) {
  const t = useT();
  const editor = useRef<HTMLDetailsElement>(null);
  const [scope, setScope] = useState<WritingPreferenceScope>("task");
  const [topic, setTopic] = useState("");
  const [guidance, setGuidance] = useState("");
  const saving = useAction();
  const selectedScope = scope === "folder" && !preferences.folder ? "task" : scope;

  async function remember() {
    await preferences.remember(selectedScope, { topic: topic.trim(), guidance: guidance.trim() });
    setTopic("");
    setGuidance("");
    if (editor.current) {
      editor.current.open = false;
      editor.current.querySelector("summary")?.focus();
    }
  }

  return (
    <fieldset className="mint-fieldset space-y-1.5 text-[12.5px]">
      <legend>{t("writing.preference.toSend")}</legend>
      {preferences.loadFailed && <ErrorNotice message="writing.preference.loadFailed" />}
      <AppliedWritingPreferences preferences={preferences.applied} />
      <details
        ref={editor}
        className="mint-disclosure open:space-y-2"
        onToggle={(event) => {
          if (event.currentTarget.open && correction)
            setGuidance((current) => current || correction.trim());
        }}
      >
        <summary>{t("writing.preference.remember")}</summary>
        <p className="mint-hint">{t("writing.preference.priority")}</p>
        <Select
          label={t("writing.preference.scope")}
          value={selectedScope}
          onChange={(value) => setScope(value as WritingPreferenceScope)}
        >
          <option value="task">{t("writing.preference.task")}</option>
          {preferences.folder && <option value="folder">{t("writing.preference.folder")}</option>}
          <option value="personal">{t("writing.preference.personal")}</option>
        </Select>
        <TextField
          label={t("writing.preference.topic")}
          value={topic}
          onChange={setTopic}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
        <TextArea
          label={t("writing.preference.guidance")}
          rows={2}
          value={guidance}
          onChange={setGuidance}
        />
        <ErrorNotice message={saving.problem && "writing.preference.saveFailed"} />
        <Button
          className="mint-btn-sm"
          disabled={!topic.trim() || !guidance.trim() || !preferences.available || saving.busy}
          onClick={() => void saving.run(remember, () => true)}
        >
          {t("writing.preference.save")}
        </Button>
      </details>
    </fieldset>
  );
}
