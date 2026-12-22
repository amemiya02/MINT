import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, ErrorNotice, Working } from "../ui/controls.tsx";
import type {
  SavedWritingSkill,
  WritingSkillDraft,
  WritingSkillTool,
} from "./saved-writing-skills.ts";
import { useAction } from "./useAction.ts";
import { announceChange, useLoaded, watchChanges } from "./useLoaded.ts";
import {
  type WritingAction,
  type WritingSkillId,
  writingActions,
  writingSkillResult,
  writingSkillSteps,
} from "./writing-skills.ts";

async function preferenceFile(folder: string, skill: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(folder));
  const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"));
  return `writing-skill-${skill}-${key.join("")}.json`;
}

/** The action the author chose for a skill in this folder. */
export function useWritingSkillAction(folder: string | null, id?: string) {
  const platform = usePlatform();
  const key = folder && id ? JSON.stringify([folder, id]) : null;
  const saving = useAction();
  const { value, failed } = useLoaded(
    async () => {
      const text = folder && id && (await platform.readAppData(await preferenceFile(folder, id)));
      return { key, action: writingActions.find((action) => JSON.stringify(action) === text) };
    },
    [platform, key],
    watchChanges("writingSkillAction", true),
  );
  // What is known stays in use while it is read again, so Send never blinks off under a click.
  const known = value?.key === key ? value : undefined;
  const loading = !!key && !known && !failed;

  return {
    action: known?.action,
    loading,
    saving: saving.busy,
    failed: failed || !!saving.problem,
    async remember(action: WritingAction) {
      if (!folder || !id || loading) return;
      await saving.run(
        async () => {
          await platform.writeAppData(await preferenceFile(folder, id), JSON.stringify(action));
          announceChange("writingSkillAction");
        },
        () => true,
      );
    },
  };
}

export function WritingSkillPlan({
  builtin,
  custom,
  folder,
  action,
  preference,
  children,
}: {
  readonly builtin?: WritingSkillId;
  readonly custom?: SavedWritingSkill;
  readonly folder: string | null;
  readonly action: WritingAction;
  readonly preference: ReturnType<typeof useWritingSkillAction>;
  /** What the author can do with a saved skill. */
  readonly children?: ReactNode;
}) {
  const t = useT();
  return (
    <fieldset className="mint-fieldset space-y-1 text-[12.5px]">
      <legend>{t("writing.skill.plan")}</legend>
      {custom ? (
        <>
          <WritingSkillDetails draft={custom} />
          {children}
        </>
      ) : (
        builtin && (
          <>
            <p className="font-medium">{t(`writing.skill.${builtin}`)}</p>
            <ol className="list-decimal space-y-0.5 pl-5">
              {writingSkillSteps(t, builtin).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mint-hint">{t("writing.skill.preserve")}</p>
            <p className="mint-hint">{writingSkillResult(t, action)}</p>
            <p className="mint-hint">{t("writing.skill.noTools")}</p>
          </>
        )
      )}
      {folder && (
        <div className="space-y-1.5 border-t border-(--mint-line) pt-2 wrap-anywhere">
          {preference.loading ? (
            <Working message="writing.skill.loading" />
          ) : (
            <>
              {preference.action ? (
                <p role="status">
                  {t("writing.skill.remembered", {
                    folder,
                    action: t(`writing.${preference.action}`),
                  })}
                </p>
              ) : (
                !preference.failed && (
                  <p className="mint-hint">{t("writing.skill.noRemembered", { folder })}</p>
                )
              )}
              {preference.failed && <ErrorNotice message="writing.skill.preferenceFailed" />}
              <Button
                className="mint-btn-sm mint-btn-wrap max-w-full shrink"
                disabled={preference.saving || (action === preference.action && !preference.failed)}
                onClick={() => void preference.remember(action)}
              >
                {t("writing.skill.remember", { folder })}
              </Button>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}

export function WritingSkillDetails({ draft }: { readonly draft: WritingSkillDraft }) {
  return (
    <>
      <p className="font-medium wrap-anywhere">{draft.name}</p>
      <p className="whitespace-pre-wrap wrap-anywhere">{draft.steps}</p>
      <p className="whitespace-pre-wrap text-(--mint-muted) wrap-anywhere">{draft.result}</p>
      <WritingSkillRequirements draft={draft} />
    </>
  );
}

export function WritingSkillRequirements({ draft }: { readonly draft: WritingSkillDraft }) {
  const t = useT();
  return (
    <>
      <p className="mint-hint">
        {t("writing.skill.materialScope", { scope: t(`writing.scope.${draft.scope}`) })}
      </p>
      <p className="mint-hint">
        {t("writing.skill.defaultAction", { action: t(`writing.${draft.action}`) })}
      </p>
      {!!draft.materials?.length && (
        <p className="mint-hint">
          {t("writing.skill.materialSlots", {
            kinds: draft.materials.map((kind) => t(`writing.skill.material.${kind}`)).join(" · "),
          })}
        </p>
      )}
      {draft.includeDraft && <p className="mint-hint">{t("writing.skill.draftSlot")}</p>}
      {draft.folderSearch && <p className="mint-hint">{t("writing.skill.folderSlot")}</p>}
      <WritingSkillTools tools={draft.tools} />
    </>
  );
}

function WritingSkillTools({ tools }: { readonly tools: readonly WritingSkillTool[] }) {
  const t = useT();
  return tools.length ? (
    <div className="mint-hint space-y-0.5">
      <p>{t("writing.skill.authorizeTools")}</p>
      <ul className="list-disc pl-5 text-(--mint-fg)">
        {tools.map((tool) =>
          tool.kind === "zotero" ? (
            <li key="zotero">{t("materials.zotero.tool")}</li>
          ) : (
            <li key={JSON.stringify(tool)}>
              {t("writing.skill.mcpTool", {
                name: tool.name,
                effect: t(`mcp.effect.${tool.effect}`),
              })}
            </li>
          ),
        )}
      </ul>
    </div>
  ) : (
    <p className="mint-hint">{t("writing.skill.noTools")}</p>
  );
}
