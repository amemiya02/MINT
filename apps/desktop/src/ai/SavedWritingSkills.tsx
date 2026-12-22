import { useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, ErrorNotice, TextArea, TextField } from "../ui/controls.tsx";
import {
  exportWritingSkill,
  importWritingSkill,
  library,
  readWritingSkills,
  type SavedWritingSkill,
  saveWritingSkill,
  validWritingSkillDraft,
  type WritingSkillDraft,
} from "./saved-writing-skills.ts";
import { useAction } from "./useAction.ts";
import { useLoaded, watchChanges } from "./useLoaded.ts";
import { WritingSkillDetails, WritingSkillRequirements } from "./WritingSkillPlan.tsx";
import { writingSkillName } from "./writing-skills.ts";

const none: readonly SavedWritingSkill[] = [];

export function useSavedWritingSkills() {
  const platform = usePlatform();
  const { value, failed } = useLoaded(
    () => readWritingSkills(platform),
    [platform],
    watchChanges(library, true),
  );
  return { skills: value ?? none, failed };
}

export function WritingSkillEditor({
  draft,
  onChange,
  onSave,
  onCancel,
  saving,
}: {
  readonly draft: WritingSkillDraft;
  readonly onChange: (draft: WritingSkillDraft) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly saving: boolean;
}) {
  const t = useT();
  return (
    <fieldset className="mint-fieldset space-y-2 text-[12.5px]" disabled={saving}>
      <legend>{t("writing.skill.saveAs")}</legend>
      <TextField
        label={t("writing.skill.name")}
        maxLength={100}
        value={draft.name}
        onChange={(value) => onChange({ ...draft, name: value })}
      />
      <TextArea
        label={t("writing.skill.steps")}
        rows={3}
        maxLength={12_000}
        value={draft.steps}
        onChange={(value) => onChange({ ...draft, steps: value })}
      />
      <TextArea
        label={t("writing.skill.result")}
        rows={2}
        maxLength={4_000}
        value={draft.result}
        onChange={(value) => onChange({ ...draft, result: value })}
      />
      <div className="space-y-0.5">
        <WritingSkillRequirements draft={draft} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          className="mint-btn-primary"
          disabled={!validWritingSkillDraft(draft)}
          onClick={onSave}
        >
          {t("writing.skill.save")}
        </Button>
        <Button onClick={onCancel}>{t("unsaved.cancel")}</Button>
      </div>
    </fieldset>
  );
}

export function WritingSkillChoices({
  skills,
  suggestions,
  onChoose,
  showImport,
}: {
  readonly skills: readonly SavedWritingSkill[];
  readonly suggestions: readonly string[];
  readonly onChoose: (id: string) => void;
  readonly showImport: boolean;
}) {
  const t = useT();
  const platform = usePlatform();
  const [imported, setImported] = useState<WritingSkillDraft>();
  const { busy, problem, setProblem, run } = useAction<MessageKey>();

  async function pick() {
    const file = await platform.pickFile(".json,application/json");
    if (file) setImported(await importWritingSkill(file));
  }

  async function save(draft: WritingSkillDraft) {
    await saveWritingSkill(platform, draft);
    setImported(undefined);
  }

  return (
    <fieldset aria-label={t("writing.skill.list")} className="min-w-0 space-y-2" disabled={busy}>
      <div className="flex flex-col gap-0.5">
        {suggestions.map((id) => (
          <button
            key={id}
            type="button"
            className="mint-list-item flex-wrap gap-x-1 wrap-anywhere"
            onClick={() => onChoose(id)}
          >
            <span className="font-(family-name:--mint-font-code) text-xs text-(--mint-accent)">
              /{id}
            </span>
            <span className="text-(--mint-muted)"> · </span>
            {writingSkillName(t, id, skills)}
          </button>
        ))}
        {showImport && !imported && (
          <Button
            icon="plus"
            className="mint-btn-ghost mint-btn-sm self-start"
            onClick={() => void run(pick, () => "writing.skill.importFailed")}
          >
            {t("writing.skill.import")}
          </Button>
        )}
      </div>
      {imported && (
        <fieldset className="mint-fieldset space-y-1 text-[12.5px]">
          <legend>{t("writing.skill.reviewImport")}</legend>
          <WritingSkillDetails draft={imported} />
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              className="mint-btn-primary"
              onClick={() =>
                void run(
                  () => save(imported),
                  () => "writing.skill.saveFailed",
                )
              }
            >
              {t("writing.skill.save")}
            </Button>
            <Button
              onClick={() => {
                setImported(undefined);
                setProblem(null);
              }}
            >
              {t("unsaved.cancel")}
            </Button>
          </div>
        </fieldset>
      )}
      <ErrorNotice message={problem} />
    </fieldset>
  );
}

export function ExportWritingSkillButton({ skill }: { readonly skill: SavedWritingSkill }) {
  const t = useT();
  const platform = usePlatform();
  const { busy, problem, run } = useAction();
  const save = () =>
    exportWritingSkill(platform, skill, t("writing.skill.export"), t("writing.skill.file"));
  return (
    <>
      <Button
        icon="download"
        className="mint-btn-sm"
        disabled={busy}
        onClick={() => void run(save, () => true)}
      >
        {t("writing.skill.export")}
      </Button>
      <ErrorNotice message={problem && "writing.skill.exportFailed"} />
    </>
  );
}
