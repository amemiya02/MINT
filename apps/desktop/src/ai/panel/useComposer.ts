import type { TextRange } from "@mint/editor";
import { useRef, useState } from "react";
import { useT } from "../../i18n/index.ts";
import { documentExtensions, isWithin } from "../../paths.ts";
import { usePlatform } from "../../platform/context.ts";
import { useSettings } from "../../settings/useSettings.ts";
import { useTabStore } from "../../tabs/context.ts";
import { tabName } from "../../tabs/tab-name.ts";
import { isFolderDocumentPath } from "../folder-changes.ts";
import { useMaterialCapacity } from "../MaterialCapacity.tsx";
import { useModelVision } from "../ModelVision.tsx";
import { useStore } from "../observable.ts";
import { useSavedWritingSkills } from "../SavedWritingSkills.tsx";
import { validWritingSkillDraft, type WritingSkillDraft } from "../saved-writing-skills.ts";
import type { Attempt, WritingTaskInput } from "../session/attempt.ts";
import { type FolderSnapshot, readFolder } from "../session/folder-task.ts";
import { comparedTarget, passageTarget } from "../session/proposal-target.ts";
import type { WritingFailure } from "../session/writing-failure.ts";
import {
  buildWritingRequest,
  type WritingInstruction,
  type WritingScope,
  writingMethod,
} from "../session/writing-request.ts";
import { useNamedMaterials } from "../TaskContext.tsx";
import { useLoaded } from "../useLoaded.ts";
import { largeWritingSelection, useWritingCallLimit } from "../WritingCallLimit.tsx";
import { useWritingPreferences } from "../WritingPreferences.tsx";
import { useWritingSkillAction } from "../WritingSkillPlan.tsx";
import { useWritingToolPicker } from "../WritingTool.tsx";
import { writingConnectionChoice } from "../writing-connection-choice.ts";
import { writingPreferenceFolder } from "../writing-preferences.ts";
import {
  effectiveWritingRecipient,
  sameRecipient,
  type WritingRecipient,
  writingRecipientLabel,
} from "../writing-recipients.ts";
import type { WritingRequest } from "../writing-sender.ts";
import { asksToApply, readWritingSkill, type WritingAction } from "../writing-skills.ts";
import type { WritingToolPlan } from "../writing-tool-call.ts";
import type { ShownSession } from "./session-context.ts";
import { useDraft } from "./useDraft.ts";

function connectionSetting(scope: WritingScope) {
  if (scope === "folder") return "multiFileWritingConnection";
  return scope === "document" ? "reviewWritingConnection" : "defaultWritingConnection";
}

export type Composer = ReturnType<typeof useComposer>;

/** Words and material the author has not sent yet. */
export function useUnsentMessage() {
  const [instruction, setInstruction] = useState("");
  /** What was sent from here last. Its words stay until it has arrived. */
  const outgoing = useRef<{ readonly request: WritingRequest; readonly words: string }>(null);
  return { instruction, setInstruction, outgoing, named: useNamedMaterials() };
}

/** The message being written: its instruction, what goes with it and who receives it. */
export function useComposer(
  { session, tab: { path, untitled }, folder, connections }: ShownSession,
  {
    unsent: { instruction, setInstruction, named },
    trial: attempt,
    drafting = false,
  }: {
    readonly unsent: ReturnType<typeof useUnsentMessage>;
    /** A skill being tried out, on the text that is selected now. */
    readonly trial?: { readonly draft: WritingSkillDraft; readonly passage: TextRange };
    /** The reply becomes the first text of a blank page. */
    readonly drafting?: boolean;
  },
) {
  const t = useT();
  const platform = usePlatform();
  const store = useTabStore();
  const { recipients, loading } = connections;
  const { settings } = useSettings();
  const { origin, ledger } = session;
  const { editor } = origin;
  const root = origin.folder;
  const draft = useDraft(editor);
  const turns = useStore(ledger, (state) => state.turns);
  const folderRevision = useStore(session, (state) => state.folderRevision);
  const trial = attempt?.draft;
  const passage = attempt?.passage ?? origin.range.current();
  const selection = draft.slice(passage.from, passage.to);

  const [chosenScope, setChosenScope] = useState<WritingScope | null>(null);
  const [chosenAction, setChosenAction] = useState<WritingAction | null>(null);
  const [recipientId, setRecipientId] = useState<string | null>(
    () => ledger.turns.findLast((turn) => !turn.alternativeTo)?.recipientId ?? null,
  );
  const [includeDraft, setIncludeDraft] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(true);
  const [maySearch, setMaySearch] = useState(false);
  const [targets, setTargets] = useState<ReadonlySet<string>>(new Set());
  const [writeTargetText, setWriteTargetText] = useState("");
  const [reading, setReading] = useState(false);

  const { value: folderPaths, failed: folderFailed } = useLoaded(
    () => !!root && platform.listFolderFiles(root, documentExtensions),
    // A finished batch may change the listed documents.
    [root, platform, folderRevision],
  );

  const library = useSavedWritingSkills();
  const savedSkills = drafting
    ? {
        ...library,
        skills: library.skills.filter(
          ({ format, scope, action }) =>
            format === "draft" && scope === "instruction" && action === "direct",
        ),
      }
    : library;
  const readSkill = (value: string) => readWritingSkill(value, savedSkills.skills, !drafting);
  const skill = readSkill(instruction);
  const skillFolder =
    folder && (root ? root === folder : !path || isWithin(path, folder)) ? folder : null;
  const skillAction = useWritingSkillAction(skillFolder, skill.id);
  const preferences = useWritingPreferences(
    root ?? writingPreferenceFolder(folder, path),
    session.taskPreferences,
  );
  const callLimit = useWritingCallLimit();
  const tool = useWritingToolPicker();
  const visionFor = useModelVision();

  // The author asked about a passage. When it is gone they say what to send instead.
  const passageGone = !trial && !!origin.text && !selection;
  const preferredScope = drafting
    ? "instruction"
    : (trial?.scope ??
      skill.custom?.scope ??
      (selection || passageGone ? "selection" : "document"));
  const wantedScope = chosenScope ?? preferredScope;
  const scope: WritingScope = root
    ? "folder"
    : wantedScope === "folder" || (wantedScope === "selection" && !selection && !passageGone)
      ? selection
        ? "selection"
        : "instruction"
      : wantedScope;
  const connectionChoice = writingConnectionChoice(settings, connectionSetting(scope));
  const recipient = effectiveWritingRecipient(recipients, recipientId ?? connectionChoice);
  // What was allowed for one recipient does not pass to the next one, whoever changes it.
  const [allowedFor, setAllowedFor] = useState(recipientId);
  if (recipient && !(allowedFor && sameRecipient(recipient, allowedFor))) {
    setAllowedFor(recipient.id);
    if (allowedFor) {
      setMaySearch(false);
      setTargets(new Set());
      setWriteTargetText("");
      setIncludeHistory(false);
      tool.clear();
    }
  }
  const label = recipient && writingRecipientLabel(t, recipient);
  const editsCopy = recipient?.kind === "agent" && recipient.access === "taskCopy";
  const canEdit =
    (scope === "selection" && !!selection) ||
    ((scope === "document" || scope === "folder") && editsCopy);
  const saysDirect = asksToApply(skill.id ? skill.instruction : instruction);
  const wantedAction =
    chosenAction ??
    trial?.action ??
    (saysDirect ? "direct" : skillAction.action) ??
    skill.custom?.action ??
    (turns.length && scope !== "folder" ? "comment" : "preview");
  const action: WritingAction = drafting
    ? "direct"
    : !canEdit
      ? "comment"
      : trial && scope === "folder" && wantedAction === "direct"
        ? "preview"
        : wantedAction;
  const editing = action !== "comment" && !drafting;
  const folderCopy = (scope === "folder" && editing && root) || null;
  const writesFolder = !trial && !!folderCopy && action === "direct";
  const writeTargets = [...new Set(writeTargetText.split("\n").filter((path) => path.trim()))];
  const invalidWriteTargets = writeTargets.some((path) => !isFolderDocumentPath(path));
  // Searching the working folder is offered only to a task that belongs to it.
  const searchable = !root || root === folder ? folder : null;
  const searchFolder = maySearch ? searchable : null;

  const selectedText = scope === "selection" ? selection : undefined;
  const editsDocument = scope === "document" && editing;
  const currentDraft =
    scope === "document" || (scope === "selection" && includeDraft)
      ? {
          name: tabName(t, { path, untitled }),
          text: editsDocument ? draft : draft.replace(/^\uFEFF/, ""),
        }
      : undefined;
  const capacity = useMaterialCapacity({
    recipient: label,
    selectedText,
    draft: currentDraft,
    entries: named.entries,
    folderSearch: !!searchFolder,
    editing,
    wholeDraftEdit: editsDocument || !!folderCopy,
  });
  const vision = visionFor(recipient);
  const plansCalls =
    scope === "document" ||
    scope === "folder" ||
    !!currentDraft ||
    named.entries.length > 0 ||
    !!searchFolder ||
    !!tool.plan ||
    (selectedText?.length ?? 0) >= largeWritingSelection;

  const hasInstruction = trial
    ? validWritingSkillDraft({ ...trial, name: trial.name || "trial" })
    : !!instruction.trim() && !skill.suggestions?.length && !skillAction.loading;
  const missingSelection = scope === "selection" && !selection;
  const canSend =
    hasInstruction &&
    !missingSelection &&
    !reading &&
    !loading &&
    !!recipient &&
    !!capacity.plan &&
    preferences.available &&
    !tool.incomplete &&
    !(plansCalls && callLimit.invalid) &&
    !named.loading &&
    !named.unconfirmed &&
    !(named.hasImages && !vision?.verified) &&
    (scope !== "folder" || (folderCopy ? !!folderPaths : !!searchFolder)) &&
    !(writesFolder && (!writeTargets.length || invalidWriteTargets));

  /** Something in the send details needs an answer first, or went wrong. */
  const detailsNeeded =
    (scope === "folder" && !folderCopy) ||
    !capacity.plan ||
    capacity.exceeded ||
    (plansCalls && callLimit.invalid) ||
    tool.incomplete ||
    preferences.loadFailed;

  function changeRecipient(id: string) {
    setRecipientId(id);
    if (root) setChosenAction(null);
  }

  function changeInstruction(value: string) {
    const next = readSkill(value);
    if (skill.id && skill.id !== next.id) setChosenAction(null);
    if (next.custom && next.id !== skill.id) {
      setChosenScope(null);
      setMaySearch(false);
      setIncludeDraft(false);
      setTargets(new Set());
      setWriteTargetText("");
      tool.changeAddress("");
      if (turns.length) named.clear();
    }
    setInstruction(value);
  }

  /** Collect the message as it stands. Reading a folder can fail; everything else is at hand. */
  async function prepare(): Promise<WritingTaskInput | "folderRead" | undefined> {
    const plan = capacity.plan;
    if (!canSend || !plan) return;
    let snapshot: FolderSnapshot | undefined;
    if (folderCopy && folderPaths) {
      setReading(true);
      try {
        snapshot = await readFolder(
          platform,
          store,
          folderCopy,
          folderPaths,
          targets,
          writesFolder,
        );
      } catch {
        return "folderRead";
      } finally {
        setReading(false);
      }
    }
    const words: WritingInstruction = {
      text: instruction.trim(),
      builtin: skill.builtin,
      custom: skill.custom,
      details: skill.id ? skill.instruction : "",
      trial,
    };
    const input = {
      instruction: words,
      action,
      scope,
      drafting,
      plan,
      preferences: preferences.request,
      history: includeHistory ? turns : undefined,
      includeDraft,
      folder: snapshot && {
        documents: snapshot.documents,
        writeTargets: writesFolder ? writeTargets : undefined,
      },
    };
    return {
      request: buildWritingRequest(t, input),
      authorInstruction: skill.id || drafting ? words.text : undefined,
      method: writingMethod(input, {
        materials: named.entries.map(({ material }) => material),
        tool: tool.plan,
        zotero: named.entries.some((entry) => entry.tool === "zotero"),
      }),
      action,
      scope,
      plan,
      target:
        !editing || trial
          ? undefined
          : editsDocument
            ? comparedTarget(editor, draft)
            : scope === "selection"
              ? passageTarget(editor, origin.range.current())
              : undefined,
      folder: snapshot,
      searchFolder,
      callLimit: plansCalls ? callLimit.limit : undefined,
    };
  }

  /**
   * What the end of a request means for the message being written. Returns whether the request is
   * through: one that did not arrive, or came with too much material, has to be sent again.
   */
  function settle(
    failure: WritingFailure | null | undefined,
    to: string,
    offered: WritingToolPlan | undefined,
  ): boolean {
    const arrived = failure?.arrived ?? true;
    // A tool is allowed for one message. Once that has arrived, the tool may have run.
    if (offered && arrived) tool.clear();
    if (failure?.capacity) capacity.reject(to);
    return arrived && !failure?.capacity;
  }

  /** Send a task, or send it again. Returns whether it is through, or null if it was not sent. */
  async function deliver(task: WritingTaskInput, to: WritingRecipient, offered?: WritingToolPlan) {
    const { attempt: earlier } = session.getState();
    const name = writingRecipientLabel(t, to);
    await session.send(task, to, name, offered);
    const { attempt } = session.getState();
    return attempt && attempt !== earlier ? settle(attempt.failure, name, offered) : null;
  }

  /** The tool to offer again with a message that never arrived, if the author still allows it. */
  function toolAgain({ tool: offered, failure }: Attempt) {
    const same = JSON.stringify(offered) === JSON.stringify(tool.plan);
    return failure?.arrived === false && same ? offered : undefined;
  }

  /** Clear the message, unless the author has changed its words since they were sent. */
  function sent(words = instruction): boolean {
    if (instruction !== words) return false;
    setInstruction((now) => (now === words ? "" : now));
    setChosenAction(null);
    setMaySearch(false);
    setWriteTargetText("");
    callLimit.setValue("");
    tool.clear();
    return true;
  }

  /** Put words back that were sent already, unless the author is writing others. */
  function bringBack(words: string) {
    setInstruction((now) => (now.trim() ? now : words));
  }

  const words = instruction.trim() || (turns.at(-1)?.instruction ?? "");

  return {
    drafting,
    trial: !!trial,
    instruction,
    changeInstruction,
    /** What the author may want to remember for later messages. */
    correction: readWritingSkill(words).instruction ?? words,
    skill,
    savedSkills,
    skillFolder,
    skillAction,
    scope,
    changeScope: setChosenScope,
    selection,
    missingSelection,
    action,
    changeAction: setChosenAction,
    canEdit,
    recipient,
    label,
    changeRecipient,
    /** A connection was chosen earlier but is gone. */
    unavailable: !recipient && !!(recipientId ?? connectionChoice),
    named,
    capacity,
    vision,
    tool,
    callLimit,
    plansCalls,
    preferences,
    currentDraft,
    includeDraft,
    setIncludeDraft,
    includeHistory,
    setIncludeHistory,
    hasHistory: turns.length > 0 && !skill.custom && !trial,
    searchable,
    searchFolder,
    allowSearch: setMaySearch,
    folder: folderCopy,
    folderPaths,
    folderFailed,
    targets,
    setTargets,
    writesFolder,
    writeTargets,
    writeTargetText,
    setWriteTargetText,
    invalidWriteTargets,
    canSend,
    detailsNeeded,
    prepare,
    settle,
    deliver,
    toolAgain,
    sent,
    bringBack,
  };
}
