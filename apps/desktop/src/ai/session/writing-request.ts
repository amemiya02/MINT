import type { Translate } from "../../i18n/index.ts";
import type { MaterialPlan } from "../MaterialCapacity.tsx";
import {
  type SavedWritingSkill,
  savedSkillInstruction,
  type WritingMethod,
  type WritingSkillDraft,
  type WritingSkillTool,
  writingSkillMaterials,
} from "../saved-writing-skills.ts";
import type { AppliedWritingPreference } from "../writing-preferences.ts";
import type { NamedMaterial, WritingRequest, WritingTurn } from "../writing-sender.ts";
import {
  type WritingAction,
  type WritingSkillId,
  writingSkillInstruction,
} from "../writing-skills.ts";
import type { WritingToolPlan } from "../writing-tool-call.ts";
import type { Turn } from "./suggestion-ledger.ts";

export type WritingScope = "selection" | "document" | "instruction" | "folder";

/** The author's words and the skill they name. */
export interface WritingInstruction {
  readonly text: string;
  readonly builtin?: WritingSkillId;
  readonly custom?: SavedWritingSkill;
  /** What the author typed after the skill's name. */
  readonly details: string;
  /** A method being tried out before it is saved. It replaces the typed instruction. */
  readonly trial?: WritingSkillDraft;
}

interface WritingRequestInput {
  readonly instruction: WritingInstruction;
  readonly action: WritingAction;
  readonly scope: WritingScope;
  /** The reply becomes the first text of a blank page. */
  readonly drafting?: boolean;
  readonly plan: MaterialPlan;
  readonly preferences?: readonly AppliedWritingPreference[];
  /** Earlier turns, when the author sends them along. */
  readonly history?: readonly Turn[];
  readonly includeDraft?: boolean;
  readonly folder?: {
    readonly documents: NonNullable<WritingRequest["folderDocuments"]>;
    readonly writeTargets?: readonly string[];
  };
}

function skillInstruction(
  t: Translate,
  { text, builtin, custom, details, trial }: WritingInstruction,
  action: WritingAction,
) {
  if (trial) return savedSkillInstruction(t, trial, action);
  if (custom) return savedSkillInstruction(t, custom, action, details);
  if (builtin) return writingSkillInstruction(t, { id: builtin, instruction: details }, action);
  return text;
}

/** What earlier turns of a task tell the next recipient: finished replies and comments on edits. */
function writingHistory(turns: readonly Turn[]): WritingTurn[] {
  return turns
    .filter(({ alternativeTo }) => !alternativeTo)
    .flatMap(({ status, instruction, skillInstruction, reply, suggestions }) => [
      ...((status ?? "complete") === "complete" && reply
        ? [{ instruction: skillInstruction ?? instruction, reply }]
        : []),
      ...(suggestions?.flatMap(
        ({ comments }) => comments?.map(({ instruction, reply }) => ({ instruction, reply })) ?? [],
      ) ?? []),
    ]);
}

/** Turn the author's choices into the request a writing connection receives. */
export function buildWritingRequest(
  t: Translate,
  { instruction, action, drafting, plan, preferences, history, folder }: WritingRequestInput,
): WritingRequest {
  const { custom, trial } = instruction;
  const draft =
    drafting ||
    (!folder &&
      (trial?.format === "draft" || (action === "comment" && custom?.format === "draft")));
  const earlier = history && !custom && !trial ? writingHistory(history) : [];
  const words = skillInstruction(t, instruction, action);
  return {
    instruction: drafting ? t("draft.prompt", { instruction: words }) : words,
    preferences,
    selectedText: plan.selectedText,
    taskContext: plan.contexts[0],
    history: earlier.length ? earlier : undefined,
    responseFormat: draft ? "draft" : action === "comment" || folder ? undefined : "replacement",
    folderDocuments: folder?.documents,
    folderWriteTargets: folder?.writeTargets,
  };
}

/** How the turn was made, so the author can save it as a writing skill later. */
export function writingMethod(
  {
    instruction: { custom, details },
    action,
    scope,
    drafting,
    plan,
    includeDraft,
  }: WritingRequestInput,
  {
    materials,
    tool,
    zotero,
  }: {
    readonly materials: readonly NamedMaterial[];
    readonly tool?: WritingToolPlan;
    readonly zotero: boolean;
  },
): WritingMethod {
  const tools: WritingSkillTool[] = zotero ? [{ kind: "zotero" }] : [];
  if (tool) tools.push({ kind: "mcp", name: tool.tool.name, effect: tool.effect });
  return {
    action,
    scope,
    tools,
    materials: writingSkillMaterials(materials),
    includeDraft: scope === "selection" && includeDraft ? true : undefined,
    folderSearch: plan.contexts[0]?.folderSearch,
    format: drafting ? "draft" : custom?.format,
    ...(custom && {
      steps: custom.steps + (details ? `\n${details}` : ""),
      result: custom.result,
    }),
  };
}
