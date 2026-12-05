import type { EditorEvent, MintEditor, TextRange } from "@mint/editor";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { documentExtensions, isWithin, parentPath, relativePath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { useDialect } from "../settings/useDialect.ts";
import { useSettings, useShortcut } from "../settings/useSettings.ts";
import { useTabStore } from "../tabs/context.ts";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { FocusedWritingReview, type ReviewEntry } from "./FocusedWritingReview.tsx";
import { FolderWritingReview } from "./FolderWritingReview.tsx";
import {
  type FolderBatchJournal,
  reconcileFolderBatch,
  runFolderBatch,
} from "./folder-batch-journal.ts";
import { isFolderDocumentPath, planFolderChanges } from "./folder-changes.ts";
import {
  type MaterialPlan,
  MaterialPlanPreview,
  useMaterialCapacity,
} from "./MaterialCapacity.tsx";
import { MaterialRequestNotice, useMaterialRequests } from "./MaterialRequest.tsx";
import { useModelVision, VisionControl } from "./ModelVision.tsx";
import { materialLabel } from "./material-display.ts";
import { isLocalModelOffline } from "./model.ts";
import { ProposedSelectionEdit } from "./ProposedSelectionEdit.tsx";
import { ReplyExcerpt } from "./ReplyExcerpt.tsx";
import {
  ExportWritingSkillButton,
  useSavedWritingSkills,
  WritingSkillChoices,
  WritingSkillEditor,
} from "./SavedWritingSkills.tsx";
import { SourcePassageReview } from "./SourcePassageReview.tsx";
import {
  makeWritingSkillDraft,
  type SavedWritingSkill,
  savedSkillInstruction,
  saveWritingSkill,
  validWritingSkillDraft,
  type WritingMethod,
  type WritingSkillDraft,
  type WritingSkillTool,
  writingSkillMaterials,
} from "./saved-writing-skills.ts";
import { type SelectionEdit, selectionEdits } from "./selection-edits.ts";
import {
  MaterialPreview,
  materialDropHandlers,
  TaskContextChecklist,
  useNamedMaterials,
} from "./TaskContext.tsx";
import { TemporarySessionClose } from "./TemporarySessionClose.tsx";
import {
  largeWritingSelection,
  useWritingCallLimit,
  WritingCallPause,
  WritingCallPlan,
  WritingReportedUsage,
  WritingRetryEstimate,
} from "./WritingCallLimit.tsx";
import {
  AppliedWritingPreferences,
  useWritingPreferences,
  WritingPreferences,
} from "./WritingPreferences.tsx";
import { useWritingSkillAction, WritingSkillPlan } from "./WritingSkillPlan.tsx";
import { useWritingTask, WritingTaskMaterials } from "./WritingTasks.tsx";
import {
  useWritingToolPicker,
  WritingToolNotice,
  WritingToolOutcome,
  WritingToolPicker,
  type WritingToolPlan,
} from "./WritingTool.tsx";
import {
  type AttemptStatus,
  failureStatus,
  isMaterialCapacityError,
  replyStatus,
  writingAttemptBusy,
  writingMaterialNames,
} from "./writing-attempt.ts";
import { writingPreferenceFolder } from "./writing-preferences.ts";
import {
  effectiveWritingRecipient,
  loadWritingRecipients,
  type WritingRecipient,
  writingConnectionChoice,
  writingRecipientLabel,
} from "./writing-recipients.ts";
import { captureWritingSelection, type WritingSelection } from "./writing-selection.ts";
import {
  contextMaterials,
  hasTaskImages,
  type NamedMaterial,
  replacementFromReply,
  splitWritingProgress,
  type TaskContext,
  type WritingReply,
  type WritingRequest,
} from "./writing-sender.ts";
import {
  readWritingSkill,
  type WritingAction,
  writingActions,
  writingSkillInstruction,
} from "./writing-skills.ts";
import {
  mapReviewRanges,
  openWritingReviews,
  type ReviewRange,
  registerTaskCheckpoint,
  type SavedReviewLink,
  type SavedSuggestion,
  type SavedTurn,
  type SavedWritingTask,
  type WritingTaskOpenRequest,
  type WritingTaskOpenResult,
  writeTaskCheckpoint,
  writingTaskWrites,
} from "./writing-tasks.ts";

const quietButton = "mint-btn mint-btn-ghost mint-btn-sm";
const quotedText =
  "mint-scroll overflow-auto whitespace-pre-wrap wrap-anywhere [font-family:inherit]";
const authorBubble =
  "ms-auto w-fit max-w-[92%] rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-2.5 wrap-anywhere";

const scopes = ["selection", "document", "instruction"] as const;
type Scope = (typeof scopes)[number] | "folder";

function connectionSettingForScope(scope: Scope) {
  if (scope === "folder") return "multiFileWritingConnection";
  if (scope === "document") return "reviewWritingConnection";
  return "defaultWritingConnection";
}
const proposedEditTracking = { followReplacedEdges: true };

function isTaskCopyRecipient(recipient?: WritingRecipient) {
  return recipient?.kind === "agent" && recipient.access === "taskCopy";
}

function editKey({ from, to, before, after }: SelectionEdit) {
  return JSON.stringify([from, to, before, after]);
}

interface Origin extends WritingSelection {
  readonly id: string;
  readonly folder?: string;
  readonly startWithSkills?: true;
}

interface Task {
  readonly request: WritingRequest;
  readonly authorInstruction?: string;
  readonly method?: WritingMethod;
  readonly trial?: true;
  readonly folderPaths?: readonly string[];
  readonly folderDiskBaselines?: ReadonlyMap<string, string>;
  readonly documentBaseline?: string;
  readonly plan?: MaterialPlan;
  readonly action: WritingAction;
  readonly scope: Scope;
  readonly searchFolder: string | null;
  readonly callLimit?: number;
  readonly seen: Set<string>;
  readonly alternativeTo?: string;
  readonly fixedRequests?: readonly WritingRequest[];
  readonly rewrite?: { index: number; position: number; current: string };
}

interface Attempt {
  readonly id: string;
  readonly task: Task;
  readonly recipientId: string;
  readonly recipient: string;
  readonly status: AttemptStatus;
  readonly partial: string;
  readonly approved: readonly NamedMaterial[];
  readonly newDecisions?: number;
  readonly folderChangeCount?: number;
  readonly capacityRejected?: boolean;
  readonly localOffline?: boolean;
}

interface Turn extends Omit<SavedTurn, "suggestions"> {
  readonly suggestions?: readonly Suggestion[];
}

type TrackedRange = ReturnType<Origin["range"]["trackSubrange"]>;
type Suggestion = Omit<SavedSuggestion, "range"> & {
  readonly range: TrackedRange;
};

interface RestoredReview {
  readonly task: SavedWritingTask;
  readonly mapper: ReturnType<typeof mapReviewRanges>;
  readonly restoreReading: boolean;
}

function savedRange(range: TrackedRange): ReviewRange {
  return { ...range.current(), located: range.hasBoundaries() };
}

function restoreRange(
  editor: MintEditor,
  range: ReviewRange,
  options?: Parameters<MintEditor["trackRange"]>[1],
): Origin["range"] {
  const tracked = editor.trackRange(range, options);
  return { ...tracked, hasBoundaries: () => range.located && tracked.hasBoundaries() };
}

function currentText({ range }: Suggestion, draft: string) {
  const { from, to } = range.current();
  return draft.slice(from, to);
}

function reviewStatus(suggestion: Suggestion, draft: string) {
  return suggestion.batchApplied &&
    suggestion.status === "applied" &&
    currentText(suggestion, draft) === suggestion.before
    ? "preview"
    : suggestion.status;
}

function canRevert(suggestion: Suggestion) {
  return suggestion.status === "applied" && suggestion.appliedText !== undefined;
}

function isApplied(suggestion: Suggestion, draft: string) {
  return (
    canRevert(suggestion) &&
    (!suggestion.range.hasBoundaries() || currentText(suggestion, draft) !== suggestion.before)
  );
}

export interface WritingAssistantRequest {
  readonly rememberPreference?: true;
  readonly folder?: string;
  readonly startWithSkills?: true;
}

interface Props {
  readonly editor: MintEditor | null;
  readonly tabId: number;
  readonly path: string | null;
  readonly name: string;
  readonly active: boolean;
  readonly platform: Platform;
  readonly folder: string | null;
  readonly askRequest: WritingAssistantRequest | null;
  readonly taskRestore: WritingTaskOpenRequest | null;
  readonly taskListRevision: number;
  readonly settingsOpen: boolean;
  readonly onAsk: () => void;
  readonly onTasks: () => void;
  readonly onOpenReview: (
    task: SavedWritingTask,
    returnToTab: number,
  ) => Promise<WritingTaskOpenResult>;
  readonly onActivate: () => void;
  readonly onSettings: () => void;
  readonly externalChange: boolean;
  readonly refreshDisk: () => Promise<boolean>;
  readonly children: ReactNode;
}

/** The editor owns its selection and scroll position, while the composer retains the task material. */
export function WritingAssistant({
  editor,
  tabId,
  path,
  name,
  active,
  platform,
  folder,
  askRequest,
  taskRestore,
  taskListRevision,
  settingsOpen,
  onAsk,
  onTasks,
  onOpenReview,
  onActivate,
  onSettings,
  externalChange,
  refreshDisk,
  children,
}: Props) {
  const t = useT();
  const [hasSelection, setHasSelection] = useState(false);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [temporary, setTemporary] = useState(false);
  const [restored, setRestored] = useState<RestoredReview | null>(null);
  const taskRunning = useRef(false);
  const [preferenceRequest, setPreferenceRequest] = useState<object | null>(null);
  const clearPreferenceRequest = useCallback(() => setPreferenceRequest(null), []);
  const [placement, setPlacement] = useState<"inline" | "sidebar" | null>(null);
  const [reviewStart, setReviewStart] = useState<{ id: string; returnToTab: number } | null>(null);
  const [hasSavedTasks, setHasSavedTasks] = useState(false);
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const lastAsk = useRef<typeof askRequest>(null);
  const lastRestore = useRef<typeof taskRestore>(null);
  const [refocus, setRefocus] = useState<object | null>(null);
  const askShortcut = useShortcut("edit.askAI");

  // biome-ignore lint/correctness/useExhaustiveDependencies: Changes to task records invalidate this document's saved task list.
  useEffect(() => {
    let current = true;
    void writingTaskWrites(platform.writingTasks)
      .then(() => platform.writingTasks.list(path))
      .then(
        (tasks) => {
          if (current) setHasSavedTasks(tasks.length > 0);
        },
        () => {},
      );
    return () => {
      current = false;
    };
  }, [platform, path, taskListRevision]);

  useEffect(() => {
    if (!editor) return;
    const refresh = () => {
      const { anchor, head } = editor.getSelection();
      setHasSelection(anchor !== head);
    };
    refresh();
    return editor.subscribe((event) => {
      if (event.type === "selection" || event.type === "change") refresh();
    });
  }, [editor]);

  useEffect(() => {
    if (!askRequest || askRequest === lastAsk.current || !editor) return;
    lastAsk.current = askRequest;
    if (askRequest.rememberPreference) {
      setPreferenceRequest(askRequest);
      if (origin) {
        setPlacement("sidebar");
        return;
      }
    } else {
      setPreferenceRequest(null);
    }
    if (taskRunning.current || temporary) {
      setPlacement("sidebar");
      return;
    }
    // Asking again while the composer is open, without choosing other text, returns to it
    // rather than starting over and dropping what was typed there.
    if (
      origin?.editor === editor &&
      placement &&
      !askRequest.folder &&
      !askRequest.startWithSkills
    ) {
      const { anchor, head } = editor.getSelection();
      const range = origin.range.current();
      if (
        anchor === head ||
        (Math.min(anchor, head) === range.from && Math.max(anchor, head) === range.to)
      ) {
        setRefocus({});
        return;
      }
    }
    const selection = captureWritingSelection(editor, true);
    if (!selection) return;
    setOrigin({
      id: crypto.randomUUID(),
      ...selection,
      folder: askRequest.folder,
      startWithSkills: askRequest.startWithSkills,
    });
    setRestored(null);
    setPlacement(askRequest.folder ? "sidebar" : "inline");
  }, [askRequest, editor, origin, placement, temporary]);

  useEffect(() => () => origin?.range.release(), [origin]);

  useEffect(() => {
    if (!origin || origin.editor !== editor) return;
    const reviews = openWritingReviews(platform.writingTasks);
    reviews.set(origin.id, {
      tabId,
      busy: busyTask === origin.id,
      temporary,
      focus(returnToTab) {
        onActivate();
        setPlacement("sidebar");
        if (returnToTab !== undefined) setReviewStart({ id: origin.id, returnToTab });
      },
      remove() {
        setPlacement(null);
        setOrigin(null);
        setRestored(null);
      },
    });
    return () => {
      reviews.delete(origin.id);
    };
  }, [busyTask, editor, onActivate, origin, platform, tabId, temporary]);

  const restoreTask = useEffectEvent((editor: MintEditor, request: WritingTaskOpenRequest) => {
    const { task, returnToTab } = request;
    if (taskRunning.current || temporary) {
      request.complete(temporary ? "temporary" : false);
      return;
    }
    const mapper = mapReviewRanges(task.baseline, editor.getText());
    const location = mapper.range(task.origin);
    const range = restoreRange(editor, location);
    const selectionMapper = mapReviewRanges(
      task.origin.text,
      editor.getText().slice(location.from, location.to),
    );
    setOrigin({
      id: task.id,
      editor,
      text: task.origin.text,
      range: {
        ...range,
        trackSubrange(part, options) {
          const mapped = selectionMapper.range({ ...part, located: location.located });
          const subrange = range.trackSubrange(mapped, options);
          return { ...subrange, hasBoundaries: () => mapped.located && subrange.hasBoundaries() };
        },
      },
      folder: task.folder,
    });
    setRestored({ task, mapper, restoreReading: returnToTab === undefined });
    setPreferenceRequest(null);
    setPlacement("sidebar");
    if (returnToTab !== undefined) setReviewStart({ id: task.id, returnToTab });
    request.complete(true);
  });
  useEffect(() => {
    if (!editor || !taskRestore || lastRestore.current === taskRestore) return;
    lastRestore.current = taskRestore;
    restoreTask(editor, taskRestore);
  }, [editor, taskRestore]);

  return (
    <div
      className={`relative grid min-h-0 min-w-0 flex-1 ${
        placement === "sidebar"
          ? "grid-rows-[minmax(0,1fr)_minmax(0,45%)] md:grid-cols-[minmax(0,1fr)_min(22rem,45%)] md:grid-rows-1"
          : "grid-rows-1"
      }`}
    >
      <div className="min-h-0 min-w-0">{children}</div>
      {!placement && active && (hasSelection || origin || hasSavedTasks) && (
        <div className="mint-popover absolute right-4 bottom-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-center justify-end gap-1 border border-(--mint-line) p-1">
          {hasSavedTasks && (
            <button type="button" className="mint-btn mint-btn-ghost" onClick={onTasks}>
              <Icon name="history" size={14} />
              {t("writing.tasks")}
            </button>
          )}
          {origin && (
            <button
              type="button"
              className="mint-btn mint-btn-ghost"
              onClick={() => setPlacement(restored ? "sidebar" : "inline")}
            >
              {t("writing.resume")}
            </button>
          )}
          {hasSelection && (
            <button
              type="button"
              className="mint-btn mint-btn-primary"
              title={
                askShortcut ? `${t("writing.ask")} (${formatAccelerator(askShortcut)})` : undefined
              }
              aria-keyshortcuts={askShortcut ? ariaKeyShortcut(askShortcut) : undefined}
              onClick={onAsk}
            >
              <Icon name="textCursor" size={14} />
              {t("writing.ask")}
            </button>
          )}
        </div>
      )}
      {origin && origin.editor === editor && (
        <Composer
          key={origin.id}
          origin={origin}
          tabId={tabId}
          path={path}
          name={name}
          placement={placement}
          refocus={refocus}
          preferenceRequest={preferenceRequest}
          onPreferenceOpened={clearPreferenceRequest}
          reviewStart={reviewStart?.id === origin.id ? reviewStart : null}
          setPlacement={setPlacement}
          active={active}
          taskRunning={taskRunning}
          platform={platform}
          folder={folder}
          settingsOpen={settingsOpen}
          onSettings={onSettings}
          externalChange={externalChange}
          refreshDisk={refreshDisk}
          restored={restored}
          temporary={temporary}
          onTemporaryChange={setTemporary}
          onEndTemporary={() => {
            setTemporary(false);
            setPlacement(null);
            setOrigin(null);
          }}
          onSaved={() => {
            if (!origin.folder) setHasSavedTasks(true);
          }}
          onTasks={onTasks}
          onOpenReview={onOpenReview}
          onBusyChange={setBusyTask}
        />
      )}
    </div>
  );
}

function Composer({
  origin,
  tabId,
  path,
  name,
  placement,
  refocus,
  preferenceRequest,
  onPreferenceOpened,
  reviewStart,
  setPlacement,
  taskRunning,
  active,
  platform,
  folder,
  settingsOpen,
  onSettings,
  externalChange,
  refreshDisk,
  restored,
  temporary,
  onTemporaryChange,
  onEndTemporary,
  onSaved,
  onTasks,
  onOpenReview,
  onBusyChange,
}: Pick<
  Props,
  | "tabId"
  | "path"
  | "name"
  | "active"
  | "platform"
  | "folder"
  | "settingsOpen"
  | "onSettings"
  | "onOpenReview"
  | "onTasks"
  | "externalChange"
  | "refreshDisk"
> & {
  readonly origin: Origin;
  readonly restored: RestoredReview | null;
  readonly temporary: boolean;
  readonly onTemporaryChange: (temporary: boolean) => void;
  readonly onEndTemporary: () => void;
  readonly onSaved: () => void;
  readonly onBusyChange: (id: string | null) => void;
  readonly placement: "inline" | "sidebar" | null;
  /** Changes when Ask AI is run again while this composer is open: focus returns to it. */
  readonly refocus: object | null;
  readonly preferenceRequest: object | null;
  readonly onPreferenceOpened: () => void;
  readonly reviewStart: { readonly returnToTab: number } | null;
  readonly taskRunning: { current: boolean };
  readonly setPlacement: (placement: "inline" | "sidebar" | null) => void;
}) {
  const t = useT();
  const [instruction, setInstruction] = useState(origin.startWithSkills ? "/" : "");
  const preferences = useWritingPreferences(
    platform,
    origin.folder ?? writingPreferenceFolder(folder, path),
    restored?.task.taskPreferences,
  );
  const taskPreferences = preferences.task;
  const { settings } = useSettings();
  const [scope, setScope] = useState<Scope>(
    origin.folder ? "folder" : origin.text ? "selection" : "document",
  );
  const [actionOverride, setActionOverride] = useState<WritingAction | null>(null);
  const [folderPaths, setFolderPaths] = useState<readonly string[]>();
  const [folderListingFailed, setFolderListingFailed] = useState(false);
  const [folderSelection, setFolderSelection] = useState<{
    recipientId: string;
    paths: ReadonlySet<string>;
  }>();
  const dialect = useDialect(!!origin.folder && settings.wikilinkFolders.includes(origin.folder));
  const [includeDraft, setIncludeDraft] = useState(false);
  const [allowedFolder, setAllowedFolder] = useState<{
    path: string;
    recipientId: string;
  } | null>(null);
  const named = useNamedMaterials();
  const savedSkills = useSavedWritingSkills(platform);
  const [skillDraft, setSkillDraft] = useState<WritingSkillDraft | null>(null);
  const beforeSkillTrial = useRef<{
    scope: Scope;
    actionOverride: WritingAction | null;
    recipientId: string | null;
    includeHistory: boolean;
  }>(null);
  const [savingSkill, setSavingSkill] = useState(false);
  const [skillSaveFailed, setSkillSaveFailed] = useState(false);
  const [lastSavedSkill, setLastSavedSkill] = useState<SavedWritingSkill>();
  const [trialResult, setTrialResult] = useState<{
    status: AttemptStatus;
    text: string;
    files?: WritingReply["fileChanges"];
  }>();
  const materialRequests = useMaterialRequests(platform.sendMcpRequest);
  const callLimit = useWritingCallLimit();
  const comparisonLimit = useWritingCallLimit();
  const toolPicker = useWritingToolPicker(platform.sendMcpRequest);
  const toolApproval = materialRequests.externalTool;
  const [includeHistory, setIncludeHistory] = useState(true);
  const [recipients, setRecipients] = useState<readonly WritingRecipient[]>([]);
  const [recipientId, setRecipientId] = useState<string | null>(
    (restored?.task.pending?.alternativeTo ? undefined : restored?.task.pending?.recipientId) ??
      restored?.task.turns.findLast((turn) => !turn.alternativeTo)?.recipientId ??
      null,
  );
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const [title, setTitle] = useState(restored?.task.title ?? "");
  const [confirmTemporaryClose, setConfirmTemporaryClose] = useState(false);
  const [closingTemporary, setClosingTemporary] = useState(false);
  const [temporaryCleanupFailed, setTemporaryCleanupFailed] = useState(false);
  const temporaryAgentCopy = useRef(false);
  const finishTabClose = useRef<((allow: boolean) => void) | null>(null);
  const savedAt = useRef(restored?.task.updatedAt);
  const [ready, setReady] = useState(!restored);
  const [saveFailed, setSaveFailed] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [retryId, setRetryId] = useState("");
  const [baselineId, setBaselineId] = useState<string | null>(null);
  const [comparisonId, setComparisonId] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const [folderWriting, setFolderWriting] = useState(false);
  const [folderAuthorization, setFolderAuthorization] = useState<{
    recipient: string;
    text: string;
  }>();
  const busy = folderWriting || writingAttemptBusy(attempt?.status);
  const store = useTabStore();
  const [error, setError] = useState<
    | "sendFailed"
    | "sendUnauthorized"
    | "sendNotFound"
    | "agentChanged"
    | "agentTaskCopyUnavailable"
    | "missingSelection"
    | "visionRequired"
    | "folderRead"
    | null
  >(null);
  const input = useRef<HTMLInputElement>(null);
  const review = useRef<HTMLElement>(null);
  const reviewScroll = useRef(restored?.task.reviewScroll ?? 0);
  const readingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(restored?.task.pending);
  const folderJournal = useRef(restored?.task.folderJournal);
  const finishedBatch = useRef<Turn["folderChanges"]>(undefined);
  const heading = useRef<HTMLSpanElement>(null);
  const openingChanges = useRef(false);
  const mounted = useRef(true);
  const isActive = useRef(active);
  isActive.current = active;
  const isVisible = useRef(false);
  isVisible.current = active && !!placement;
  const checkingDisk = useRef(false);
  const writingBatch = useRef(false);
  const [folderRevision, setFolderRevision] = useState(0);
  const trackedSuggestions = useRef(new Set<TrackedRange>());
  const [showSource, setShowSource] = useState(restored?.task.showSource ?? false);
  const [reviewSelection, setReviewSelection] = useState(restored?.task.reviewSelection);
  const [focusedReview, setFocusedReview] = useState(false);
  const returnTab = useRef(tabId);
  const reading = useRef<ReturnType<MintEditor["captureReadingPosition"]> | null>(null);
  const [draft, setDraft] = useState(() => origin.editor.getText());
  const [liveSelection, setLiveSelection] = useState(() => origin.editor.getSelection());
  const connectionChoice = writingConnectionChoice(settings, connectionSettingForScope(scope));
  const recipient = recipientId
    ? (recipients.find(({ id }) => id === recipientId) ??
      effectiveWritingRecipient(recipients, recipientId))
    : effectiveWritingRecipient(recipients, connectionChoice);
  const folderTargets =
    folderSelection && folderSelection.recipientId === recipient?.id
      ? folderSelection.paths
      : undefined;
  const searchFolder =
    allowedFolder &&
    allowedFolder.path === folder &&
    allowedFolder.recipientId === recipient?.id &&
    (!origin.folder || origin.folder === folder)
      ? folder
      : null;
  const checkVision = useModelVision(platform.sendModelMessage);
  const visionFor = (candidate?: WritingRecipient) =>
    checkVision(
      candidate?.kind === "model"
        ? { id: candidate.id, connection: { id: candidate.modelId } }
        : undefined,
    );
  const vision = visionFor(recipient);
  const labelFor = (candidate: WritingRecipient) => writingRecipientLabel(t, candidate);
  const selectionText = skillDraft
    ? draft.slice(
        Math.min(liveSelection.anchor, liveSelection.head),
        Math.max(liveSelection.anchor, liveSelection.head),
      )
    : origin.text;
  const selectedText = scope === "selection" ? selectionText : undefined;
  const sendDraft = scope === "document" || (scope === "selection" && includeDraft);
  const canEditDocument = scope === "document" && isTaskCopyRecipient(recipient);
  const canEditFolder = scope === "folder" && isTaskCopyRecipient(recipient);
  const canEdit = (scope === "selection" && !!selectionText) || canEditDocument || canEditFolder;
  const skill = readWritingSkill(instruction, savedSkills.skills);
  const explicitDirect = /(?:^|[,，]\s*)(?:apply directly|直接改)[.!。！]?\s*$/i.test(
    skill.id ? skill.instruction : instruction,
  );
  const skillFolder =
    folder && (origin.folder ? origin.folder === folder : !path || isWithin(path, folder))
      ? folder
      : null;
  const skillAction = useWritingSkillAction(platform, skillFolder, skill.id);
  const canSendInstruction = skillDraft
    ? validWritingSkillDraft({ ...skillDraft, name: skillDraft.name || "trial" }) &&
      (scope !== "selection" || !!selectionText) &&
      !savingSkill
    : !!instruction.trim() && !skill.suggestions?.length && !skillAction.loading;
  const preferredAction =
    actionOverride ??
    (skillDraft
      ? skillDraft.action
      : ((explicitDirect ? "direct" : skillAction.action) ??
        skill.custom?.action ??
        (turns.length && !canEditFolder ? "comment" : "preview")));
  const action = !canEdit
    ? "comment"
    : skillDraft && canEditFolder && preferredAction === "direct"
      ? "preview"
      : preferredAction;
  const folderCopy = canEditFolder && action !== "comment" ? origin.folder : undefined;
  const folderBatch = !skillDraft && !!folderCopy && action === "direct";
  const writeTargetInput =
    folderAuthorization?.recipient === recipient?.id ? (folderAuthorization?.text ?? "") : "";
  const writeTargets = [...new Set(writeTargetInput.split("\n").filter((path) => path.trim()))];
  const invalidWriteTargets = writeTargets.some((path) => !isFolderDocumentPath(path));

  const currentDraft = sendDraft
    ? { name, text: canEditDocument && action !== "comment" ? draft : draft.replace(/^\uFEFF/, "") }
    : undefined;

  const sendLabel = recipient
    ? t("writing.sendAuthorized", {
        action: t(`writing.${action}`),
        scope: t(`writing.scope.${scope}`),
        recipient: labelFor(recipient),
      })
    : t("writing.send");

  // The visible button says "Send"; its full name spells out what goes where.
  const submitLabel = toolPicker.plan?.exact
    ? t("mcp.send", {
        send: skillDraft ? t("writing.skill.trial", { send: sendLabel }) : sendLabel,
        effect: t(`mcp.effect.${toolPicker.plan.effect}`),
      })
    : skillDraft
      ? t("writing.skill.trial", { send: sendLabel })
      : sendLabel;

  const capacity = useMaterialCapacity({
    recipient: recipient && labelFor(recipient),
    selectedText,
    draft: currentDraft,
    entries: named.entries,
    folderSearch: !!searchFolder,
    editing: action !== "comment",
    wholeDraftEdit: (canEditDocument && action !== "comment") || !!folderCopy,
  });
  const showCallPlan =
    scope === "document" ||
    scope === "folder" ||
    sendDraft ||
    named.entries.length > 0 ||
    !!searchFolder ||
    !!toolPicker.plan ||
    (selectedText?.length ?? 0) >= largeWritingSelection;

  // biome-ignore lint/correctness/useExhaustiveDependencies: A completed batch may change the listed documents.
  useEffect(() => {
    if (!origin.folder) return;
    const root = origin.folder;
    let current = true;
    void platform.listFolderFiles(root, documentExtensions).then(
      (paths) => {
        if (current) {
          setFolderListingFailed(false);
          setFolderPaths(paths);
        }
      },
      () => {
        if (current) setFolderListingFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [origin.folder, platform, folderRevision]);

  const snapshot = useCallback(
    (taskTitle: string): SavedWritingTask => {
      const editor = origin.editor;
      return {
        version: 1,
        id: origin.id,
        path,
        folder: origin.folder,
        title: taskTitle,
        updatedAt: Date.now(),
        baseline: editor.getText(),
        origin: { ...savedRange(origin.range), text: origin.text },
        reading: reading.current?.current() ?? {
          ...editor.getSelection(),
          top: editor.getVisibleRange().from,
        },
        reviewScroll: reviewScroll.current,
        reviewSelection,
        showSource,
        taskPreferences: taskPreferences.length ? taskPreferences : undefined,
        pending: pending.current,
        folderJournal: folderJournal.current,
        turns: turns.map((turn) => ({
          ...turn,
          suggestions: turn.suggestions?.map((item) => ({
            ...item,
            range: savedRange(item.range),
          })),
        })),
      };
    },
    [origin, path, reviewSelection, showSource, taskPreferences, turns],
  );

  const saveRecord = useCallback(
    (record: SavedWritingTask) =>
      writeTaskCheckpoint(platform.writingTasks, async () => {
        const previous = savedAt.current;
        if (previous === undefined) return;
        const updatedAt = Math.max(previous + 1, record.updatedAt);
        await platform.writingTasks.update({ ...record, updatedAt }, previous);
        savedAt.current = updatedAt;
      }),
    [platform],
  );

  const persist = useCallback(
    (taskTitle = title) => {
      if (temporary || !taskTitle || !ready) return;
      void saveRecord(snapshot(taskTitle)).then(
        () => {
          if (mounted.current) setSaveFailed(false);
        },
        () => {
          if (mounted.current) setSaveFailed(true);
        },
      );
    },
    [ready, saveRecord, snapshot, temporary, title],
  );

  async function journalFolderMutation(taskTitle: string, journal: FolderBatchJournal) {
    if (savedAt.current === undefined) throw new Error("Writing task has no checkpoint");
    folderJournal.current = journal;
    try {
      await saveRecord(snapshot(taskTitle));
    } catch (error) {
      if (mounted.current) setSaveFailed(true);
      throw error;
    }
  }

  const saveCheckpoint = useEffectEvent(persist);
  const saveReadingSoon = useEffectEvent(() => queueReadingSave());
  const flushReadingCheckpoint = useEffectEvent(() => {
    if (readingTimer.current === null) return;
    clearTimeout(readingTimer.current);
    readingTimer.current = null;
    persist();
  });

  function queueReadingSave() {
    if (temporary || !title || !ready) return;
    if (readingTimer.current !== null) clearTimeout(readingTimer.current);
    readingTimer.current = setTimeout(() => {
      readingTimer.current = null;
      saveCheckpoint();
    }, 150);
  }

  useEffect(() => {
    mounted.current = true;
    const tracked = trackedSuggestions.current;
    let current = true;
    if (restored) {
      const { task, mapper } = restored;
      async function restoreTurns() {
        const savedTurns = task.folderJournal
          ? await reconcileFolderBatch(platform, task.folderJournal, task.turns)
          : task.turns;
        if (!current) return;
        if (task.folderJournal) {
          folderJournal.current = undefined;
          pending.current = undefined;
        }
        setTurns(
          savedTurns.map((turn) => ({
            ...turn,
            suggestions: turn.suggestions?.map((item) => {
              const range = restoreRange(
                origin.editor,
                mapper.range(item.range),
                item.status === "preview" ? proposedEditTracking : undefined,
              );
              tracked.add(range);
              return { ...item, range };
            }),
          })),
        );
        setReady(true);
      }
      void restoreTurns();
      if (restored.restoreReading) {
        origin.editor.restoreReadingPosition({
          anchor: mapper.point(task.reading.anchor),
          head: mapper.point(task.reading.head),
          top: mapper.point(task.reading.top),
        });
      }
      if (review.current) review.current.scrollTop = reviewScroll.current;
    }
    return () => {
      current = false;
      mounted.current = false;
      flushReadingCheckpoint();
      taskRunning.current = false;
      controller.current?.abort();
      reading.current?.release();
      reading.current = null;
      for (const range of tracked) range.release();
      tracked.clear();
    };
  }, [origin, platform, restored, taskRunning]);

  useEffect(() => {
    if (
      finishedBatch.current &&
      turns.some((turn) => turn.folderChanges === finishedBatch.current)
    ) {
      finishedBatch.current = undefined;
      folderJournal.current = undefined;
    }
    persist();
  }, [persist, turns]);

  useEffect(() => {
    onBusyChange(busy ? origin.id : null);
    return () => onBusyChange(null);
  }, [busy, onBusyChange, origin.id]);

  useEffect(() => {
    if (!temporary && !origin.folder) return;
    const unregister = store.registerCloseGuard(tabId, () => {
      if (!temporary) return Promise.resolve(!writingBatch.current);
      if (finishTabClose.current) return Promise.resolve(false);
      store.activate(tabId);
      setPlacement("sidebar");
      setConfirmTemporaryClose(true);
      return new Promise((resolve) => {
        finishTabClose.current = resolve;
      });
    });
    return () => {
      unregister();
      finishTabClose.current?.(false);
      finishTabClose.current = null;
    };
  }, [origin.folder, setPlacement, store, tabId, temporary]);

  useEffect(() => {
    if (!active || !placement) return;
    const unregister = registerTaskCheckpoint(platform.writingTasks, () => saveCheckpoint());
    const unsubscribe = origin.editor.subscribe(({ type }) => {
      if (type === "selection") saveCheckpoint();
      if (type === "scroll") saveReadingSoon();
    });
    return () => {
      unregister();
      unsubscribe();
      flushReadingCheckpoint();
    };
  }, [active, origin, placement, platform]);

  useEffect(() => {
    if (ready && placement && review.current) review.current.scrollTop = reviewScroll.current;
  }, [ready, placement]);

  const onBatchHistory = useEffectEvent(syncBatchHistory);
  useEffect(() => {
    const refresh = () => setDraft(origin.editor.getText());
    refresh();
    return origin.editor.subscribe((event) => {
      if (event.type === "change") refresh();
      if (event.type === "rangeHistory") onBatchHistory(event);
    });
  }, [origin]);

  const buildingSkill = !!skillDraft;
  useEffect(() => {
    if (!buildingSkill) return;
    return origin.editor.subscribe(({ type }) => {
      if (type === "selection") setLiveSelection(origin.editor.getSelection());
    });
  }, [buildingSkill, origin]);

  useEffect(() => {
    if (settingsOpen) return;
    let current = true;
    setLoading(true);
    setLoadFailed(false);
    void loadWritingRecipients(platform).then(({ available, failed }) => {
      if (!current) return;
      setRecipients(available);
      setLoadFailed(failed);
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [platform, settingsOpen]);

  const focusComposer = useEffectEvent((restored: RestoredReview | null) => {
    if (preferenceRequest) return;
    if (openingChanges.current) {
      heading.current?.focus();
      openingChanges.current = false;
    } else if (restored) {
      review.current?.focus({ preventScroll: true });
    } else {
      input.current?.focus();
    }
  });
  useEffect(() => {
    if (placement && isActive.current && !settingsOpen) focusComposer(restored);
  }, [placement, restored, settingsOpen]);
  const returnToComposer = useEffectEvent(() => {
    if (placement && isActive.current) focusComposer(restored);
  });
  useEffect(() => {
    if (refocus) returnToComposer();
  }, [refocus]);

  function viewChanges() {
    openingChanges.current = placement !== "sidebar";
    setPlacement("sidebar");
  }

  function close() {
    if (temporary) {
      setConfirmTemporaryClose(true);
      return;
    }
    persist();
    setPlacement(null);
    origin.editor.focus();
  }

  function finishTemporaryClose(confirmed: boolean) {
    const finish = finishTabClose.current;
    finishTabClose.current = null;
    setConfirmTemporaryClose(false);
    if (confirmed) {
      onEndTemporary();
      if (!finish) requestAnimationFrame(() => store.editor(tabId)?.focus());
    }
    finish?.(confirmed);
  }

  async function endTemporarySession() {
    if (controller.current || checkingDisk.current || closingTemporary) return;
    setClosingTemporary(true);
    setTemporaryCleanupFailed(false);
    try {
      if (temporaryAgentCopy.current) await platform.writingTasks.removeTemporary(origin.id);
      finishTemporaryClose(true);
    } catch {
      setTemporaryCleanupFailed(true);
    } finally {
      setClosingTemporary(false);
    }
  }

  function openFocusedReview(returnToTab = tabId) {
    returnTab.current = returnToTab;
    reading.current ??= origin.editor.captureReadingPosition();
    setFocusedReview(true);
  }

  const startFocusedReview = useEffectEvent(openFocusedReview);
  useEffect(() => {
    if (ready && reviewStart) startFocusedReview(reviewStart.returnToTab);
  }, [ready, reviewStart]);

  function closeFocusedReview(returnToOriginal = true) {
    persist();
    reading.current?.restore();
    reading.current?.release();
    reading.current = null;
    setFocusedReview(false);
    setPlacement(temporary && returnToOriginal ? "sidebar" : null);
    if (returnToOriginal) {
      const id = returnTab.current;
      if (id !== tabId && store.getState().tabs.some((tab) => tab.id === id)) store.activate(id);
      else origin.editor.focus();
    }
  }

  async function switchReview({ id, path }: SavedReviewLink) {
    const tasks = platform.writingTasks;
    await writingTaskWrites(tasks);
    const task = (await tasks.list(path, true)).find(
      (task) => task.id === id && task.path === path,
    );
    if (!task) return false;
    const result = await onOpenReview(task, returnTab.current);
    if (result === true) closeFocusedReview(false);
    return result;
  }

  function locate() {
    const { from, to } = origin.range.current();
    if (from === to) {
      setError("missingSelection");
      return;
    }
    origin.editor.setSelection({ anchor: from, head: to, scrollIntoView: true });
    origin.editor.focus();
  }

  function releaseRange(range: TrackedRange) {
    if (trackedSuggestions.current.delete(range)) range.release();
  }

  function retrack(
    suggestion: Suggestion,
    range: TextRange,
    options?: Parameters<MintEditor["trackRange"]>[1],
  ) {
    releaseRange(suggestion.range);
    const tracked = origin.editor.trackRange(range, options);
    trackedSuggestions.current.add(tracked);
    return tracked;
  }

  function recordReversionDecision(ranges: readonly TrackedRange[], status: "reverted" | "kept") {
    const decided = new Set(ranges);
    setTurns((previous) =>
      previous.map((turn) => ({
        ...turn,
        suggestions: turn.suggestions?.map((suggestion) =>
          decided.has(suggestion.range) ? { ...suggestion, status } : suggestion,
        ),
      })),
    );
  }

  function keepCurrent(range: TrackedRange) {
    if (busy || checkingDisk.current || !trackedSuggestions.current.has(range)) return;
    recordReversionDecision([range], "kept");
  }

  function recordApplied(
    suggestion: Suggestion,
    range: TextRange,
    appliedText: string,
    before = suggestion.before,
  ): Suggestion {
    return {
      ...suggestion,
      range: retrack(suggestion, range),
      appliedText,
      before,
      status: "applied",
    };
  }

  async function applyDirectly(
    suggestions: Suggestion[],
    signal: AbortSignal,
  ): Promise<Suggestion[]> {
    if (!(await refreshDisk()) || !mounted.current || signal.aborted) return suggestions;
    const draft = origin.editor.getText();
    const applicable = suggestions.flatMap((suggestion) => {
      if (!suggestion.range.hasBoundaries()) return [];
      const range = suggestion.range.current();
      return draft.slice(range.from, range.to) === suggestion.before
        ? [{ ...range, text: suggestion.after, id: suggestion.id }]
        : [];
    });
    const target = origin.range.current();
    const { anchor, head } = origin.editor.getSelection();
    const stillAtTarget =
      isActive.current &&
      Math.min(anchor, head) === target.from &&
      Math.max(anchor, head) === target.to;
    const inserted = origin.editor.replaceRanges(applicable, {
      collapseSelection: stillAtTarget ? target : undefined,
      lineEndings: "match",
    });
    const applied = new Map(applicable.map(({ id }, index) => [id, inserted[index]]));
    const edited = origin.editor.getText();
    return suggestions.map((suggestion) => {
      const range = applied.get(suggestion.id);
      return range
        ? recordApplied(suggestion, range, edited.slice(range.from, range.to))
        : suggestion;
    });
  }

  async function revertEdits(suggestions: readonly Suggestion[], compared?: string) {
    if (busy || checkingDisk.current) return;
    checkingDisk.current = true;
    try {
      if (!(await refreshDisk()) || !mounted.current) {
        if (mounted.current) viewChanges();
        return;
      }
      const live = origin.editor.getText();
      let needsComparison = false;
      const replacements: (TextRange & { text: string; range: TrackedRange })[] = [];
      const laterEdits: TextRange[] = [];
      // If two turns touched the same text, consider the latest edit first.
      for (const suggestion of suggestions.toReversed()) {
        const { appliedText, range, before } = suggestion;
        if (!trackedSuggestions.current.has(range) || !isApplied(suggestion, live)) continue;
        const { from, to } = range.current();
        const overlaps = laterEdits.some((other) =>
          from === to || other.from === other.to
            ? from <= other.to && other.from <= to
            : from < other.to && other.from < to,
        );
        laterEdits.push({ from, to });
        if (
          !range.hasBoundaries() ||
          live.slice(from, to) !== (compared ?? appliedText) ||
          overlaps
        ) {
          needsComparison = true;
          continue;
        }
        replacements.push({ from, to, text: before, range });
      }
      if (replacements.length > 0) {
        replacements.sort((left, right) => left.from - right.from);
        origin.editor.replaceRanges(replacements, { lineEndings: "preserve" });
        recordReversionDecision(
          replacements.map(({ range }) => range),
          "reverted",
        );
      }
      if (needsComparison) viewChanges();
      else if (isActive.current && placement === "inline") origin.editor.focus();
    } finally {
      checkingDisk.current = false;
    }
  }

  function preview(edits: SelectionEdit[], documentBaseline?: string): Suggestion[] {
    const map =
      documentBaseline === undefined
        ? undefined
        : mapReviewRanges(documentBaseline, origin.editor.getText());
    return edits.map((edit) => {
      const range = map
        ? restoreRange(origin.editor, map.range({ ...edit, located: true }), proposedEditTracking)
        : origin.range.trackSubrange(edit, proposedEditTracking);
      trackedSuggestions.current.add(range);
      return { id: edit.from, before: edit.before, after: edit.after, range, status: "preview" };
    });
  }

  function updateSuggestion(index: number, position: number, update: Partial<Suggestion>) {
    setTurns((previous) =>
      previous.map((turn, i) =>
        i === index
          ? {
              ...turn,
              suggestions: turn.suggestions?.map((item, j) =>
                j === position ? { ...item, ...update } : item,
              ),
            }
          : turn,
      ),
    );
  }

  function updateBatch(updates: ReadonlyMap<Suggestion, Suggestion>) {
    if (!updates.size) return;
    setTurns((previous) =>
      previous.map((turn) => ({
        ...turn,
        suggestions: turn.suggestions?.map((item) => updates.get(item) ?? item),
      })),
    );
  }

  function syncBatchHistory({
    id,
    direction,
    ranges,
  }: Extract<EditorEvent, { type: "rangeHistory" }>) {
    const undoing = direction === "undo";
    const draft = origin.editor.getText();
    const updates = new Map<Suggestion, Suggestion>();
    for (const turn of turns) {
      for (const item of turn.suggestions ?? []) {
        if (item.sectionBatch?.id !== id || item.status !== (undoing ? "applied" : "preview"))
          continue;
        const range = ranges[item.sectionBatch.index];
        if (!range) continue;
        updates.set(
          item,
          undoing
            ? {
                ...item,
                range: retrack(item, range, proposedEditTracking),
                status: "preview",
                appliedText: undefined,
              }
            : recordApplied(item, range, draft.slice(range.from, range.to)),
        );
      }
    }
    updateBatch(updates);
  }

  async function decide(
    index: number,
    position: number,
    suggestion: Suggestion,
    acceptedText?: string,
    keepReviewFocus = false,
  ) {
    if (busy || checkingDisk.current || reviewStatus(suggestion, draft) !== "preview") return false;
    let update: Partial<Suggestion> = {
      status: "discarded",
      batchApplied: false,
      sectionBatch: undefined,
    };
    if (acceptedText !== undefined) {
      checkingDisk.current = true;
      try {
        if (!(await refreshDisk()) || !mounted.current || !suggestion.range.hasBoundaries())
          return false;
        const range = suggestion.range.current();
        if (origin.editor.getText().slice(range.from, range.to) !== acceptedText) return false;
        update = { status: "applied", batchApplied: false, sectionBatch: undefined };
        if (acceptedText !== suggestion.after) {
          const [inserted] = origin.editor.replaceRanges([{ ...range, text: suggestion.after }], {
            collapseSelection: range,
            lineEndings: "match",
          });
          if (inserted) {
            const edited = origin.editor.getText();
            update = recordApplied(
              { ...suggestion, batchApplied: false, sectionBatch: undefined },
              inserted,
              edited.slice(inserted.from, inserted.to),
              acceptedText,
            );
          }
        }
        if (isActive.current && !keepReviewFocus) origin.editor.focus();
      } finally {
        checkingDisk.current = false;
      }
    }
    updateSuggestion(index, position, update);
    return true;
  }

  async function acceptSection(entries: readonly ReviewEntry[]) {
    if (busy || checkingDisk.current) return 0;
    checkingDisk.current = true;
    try {
      if (!(await refreshDisk()) || !mounted.current || !reading.current) return 0;
      const editor = origin.editor;
      const live = editor.getText();
      // A refresh can change the outline and invalidate the section chosen in the dialog.
      if (live !== draft) return 0;
      const eligible = entries.flatMap(({ turn, position, spansSections }) => {
        const item = turns[turn]?.suggestions?.[position];
        if (
          !item ||
          spansSections ||
          item.note ||
          reviewStatus(item, live) !== "preview" ||
          !item.range.hasBoundaries() ||
          currentText(item, live) !== item.before
        )
          return [];
        return [{ ...item.range.current(), text: item.after, item }];
      });
      // Different replies can propose edits to the same passage. Leave overlapping
      // proposals pending for individual comparison.
      let end = -1;
      eligible.sort((a, b) => a.from - b.from);
      const replacements = eligible.filter(({ from, to }, index) => {
        const overlapsEarlier = from < end || from === eligible[index - 1]?.from;
        end = Math.max(end, to);
        const next = eligible[index + 1]?.from;
        return !overlapsEarlier && (next === undefined || (next >= to && next !== from));
      });
      if (!replacements.length) return 0;
      // Undo restores the selection from before the edit. Keep the author's reading
      // position in that entry while leaving the review's scroll position in place.
      reading.current.restore({ scroll: false });
      const id = crypto.randomUUID();
      const ranges = editor.replaceRanges(replacements, { lineEndings: "match", historyId: id });
      const edited = editor.getText();
      const updates = new Map<Suggestion, Suggestion>();
      for (const [index, { item }] of replacements.entries()) {
        const range = ranges[index];
        if (!range) continue;
        const applied = recordApplied(item, range, edited.slice(range.from, range.to));
        updates.set(item, { ...applied, batchApplied: false, sectionBatch: { id, index } });
      }
      updateBatch(updates);
      return updates.size;
    } finally {
      checkingDisk.current = false;
    }
  }

  function reportSendError(problem: unknown) {
    const code = problem instanceof Error ? problem.message : problem;
    setError(
      code === "agentTaskCopyUnavailable"
        ? code
        : code === "agentAccessRequired" || code === "agentChanged"
          ? "agentChanged"
          : code === 401 || code === 403 || code === "invalidKey"
            ? "sendUnauthorized"
            : code === 404
              ? "sendNotFound"
              : "sendFailed",
    );
  }

  async function rewrite(
    index: number,
    position: number,
    turn: Turn,
    suggestion: Suggestion,
    current: string,
    prompt: string,
  ) {
    const connection = recipients.find(({ id }) => id === turn.recipientId);
    if (
      !connection ||
      busy ||
      !preferences.available ||
      checkingDisk.current ||
      !suggestion.range.hasBoundaries()
    )
      return false;
    const { from, to } = suggestion.range.current();
    if (origin.editor.getText().slice(from, to) !== current) return false;
    return runTask(
      {
        request: {
          instruction: prompt,
          preferences: preferences.request,
          selectedText: current,
          history: [
            { instruction: turn.skillInstruction ?? turn.instruction, reply: suggestion.after },
          ],
          responseFormat: "replacement",
        },
        action: "preview",
        scope: "selection",
        searchFolder: null,
        seen: new Set(),
        rewrite: { index, position, current },
      },
      connection,
    );
  }

  function updateInstruction(value: string) {
    const next = readWritingSkill(value, savedSkills.skills);
    if (skill.id && skill.id !== next.id) setActionOverride(null);
    if (next.custom && next.id !== skill.id) {
      setScope(
        origin.folder
          ? "folder"
          : next.custom.scope === "folder" || (next.custom.scope === "selection" && !origin.text)
            ? origin.text
              ? "selection"
              : "instruction"
            : next.custom.scope,
      );
      setAllowedFolder(null);
      setIncludeDraft(false);
      setFolderSelection(undefined);
      setFolderAuthorization(undefined);
      toolPicker.changeAddress("");
      if (turns.length) named.clear();
    }
    setInstruction(value);
  }

  function chooseSkill(id: string) {
    updateInstruction(`/${id} `);
    input.current?.focus();
  }

  function clearSkillInputs() {
    setAllowedFolder(null);
    setIncludeDraft(false);
    setFolderSelection(undefined);
    setFolderAuthorization(undefined);
    named.clear();
    toolPicker.changeAddress("");
    callLimit.setValue("");
  }

  function startSkillDraft(turn: Turn) {
    const draft = makeWritingSkillDraft(t, turn);
    const selection = origin.editor.getSelection();
    beforeSkillTrial.current = { scope, actionOverride, recipientId, includeHistory };
    setSkillDraft(draft);
    setTrialResult(undefined);
    setLiveSelection(selection);
    setScope(
      origin.folder
        ? "folder"
        : draft.scope === "folder" ||
            (draft.scope === "selection" && selection.anchor === selection.head)
          ? "instruction"
          : draft.scope,
    );
    setActionOverride(null);
    clearSkillInputs();
    setSkillSaveFailed(false);
    setLastSavedSkill(undefined);
  }

  function finishSkillDraft() {
    const previous = beforeSkillTrial.current;
    if (previous) {
      setScope(previous.scope);
      setActionOverride(previous.actionOverride);
      setRecipientId(previous.recipientId);
      setIncludeHistory(previous.includeHistory);
      beforeSkillTrial.current = null;
    }
    clearSkillInputs();
    setSkillDraft(null);
    setTrialResult(undefined);
    setSkillSaveFailed(false);
    setError(null);
  }

  async function saveSkill() {
    if (!skillDraft || savingSkill) return;
    setSavingSkill(true);
    setSkillSaveFailed(false);
    try {
      const saved = await saveWritingSkill(platform, skillDraft);
      setLastSavedSkill(saved);
      finishSkillDraft();
    } catch {
      setSkillSaveFailed(true);
    } finally {
      setSavingSkill(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !canSendInstruction ||
      !preferences.available ||
      toolPicker.incomplete ||
      !recipient ||
      !capacity.plan ||
      (showCallPlan && callLimit.invalid) ||
      busy ||
      loading ||
      named.loading ||
      named.unconfirmed ||
      (named.hasImages && !vision?.verified) ||
      (scope === "folder" && (folderCopy ? !folderPaths : !searchFolder)) ||
      (folderBatch && (!writeTargets.length || invalidWriteTargets)) ||
      checkingDisk.current
    )
      return;
    let folderDocuments: WritingRequest["folderDocuments"];
    const folderDiskBaselines = new Map<string, string>();
    if (folderCopy && folderPaths) {
      checkingDisk.current = true;
      try {
        folderDocuments = await Promise.all(
          folderPaths
            .filter((path) => folderTargets?.has(path))
            .map(async (path) => {
              const relative = relativePath(folderCopy, path);
              if (!folderBatch) {
                const tab = store.getState().tabs.find((tab) => tab.path === path);
                const live = tab && store.getText(tab.id);
                if (live != null) return { path: relative, text: live };
              }
              const disk = await platform.readTextFile(path);
              const tab = store.getState().tabs.find((tab) => tab.path === path);
              const live = tab && store.getText(tab.id);
              if (
                tab &&
                live != null &&
                live !== disk &&
                !tab.external &&
                store.getDiskBaseline(tab.id) === disk
              )
                folderDiskBaselines.set(relative, disk);
              return { path: relative, text: live ?? disk };
            }),
        );
      } catch {
        setError("folderRead");
        return;
      } finally {
        checkingDisk.current = false;
      }
      if (!mounted.current) return;
    }
    if (!skillDraft && restored && action !== "comment" && scope === "selection") {
      const { from, to } = origin.range.current();
      if (
        !origin.range.hasBoundaries() ||
        origin.editor.getText().slice(from, to) !== origin.text
      ) {
        setError("missingSelection");
        return;
      }
    }
    const history =
      includeHistory && !skill.custom && !skillDraft
        ? turns
            .filter(({ alternativeTo }) => !alternativeTo)
            .flatMap(({ status, instruction, skillInstruction, reply, suggestions }) => [
              ...((status ?? "complete") === "complete" && reply
                ? [{ instruction: skillInstruction ?? instruction, reply }]
                : []),
              ...(suggestions?.flatMap(
                ({ comments }) =>
                  comments?.map(({ instruction, reply }) => ({ instruction, reply })) ?? [],
              ) ?? []),
            ])
        : [];
    const tools: WritingSkillTool[] = named.entries.some(({ tool }) => tool === "zotero")
      ? [{ kind: "zotero" }]
      : [];
    const chosenTool = toolPicker.plan;
    if (chosenTool)
      tools.push({ kind: "mcp", name: chosenTool.tool.name, effect: chosenTool.effect });
    const task: Task = {
      trial: skillDraft ? true : undefined,
      method: {
        action,
        scope,
        tools,
        materials: writingSkillMaterials(named.entries.map(({ material }) => material)),
        includeDraft: scope === "selection" && includeDraft ? true : undefined,
        folderSearch: searchFolder ? true : undefined,
        format: skill.custom?.format,
        ...(skill.custom && {
          steps: skill.custom.steps + (skill.instruction ? `\n${skill.instruction}` : ""),
          result: skill.custom.result,
        }),
      },
      authorInstruction: skill.id ? instruction.trim() : undefined,
      plan: capacity.plan,
      folderPaths: folderDocuments && folderPaths,
      folderDiskBaselines,
      documentBaseline: canEditDocument && action !== "comment" ? draft : undefined,
      request: {
        instruction: skillDraft
          ? savedSkillInstruction(t, skillDraft, action)
          : skill.custom
            ? savedSkillInstruction(t, skill.custom, action, skill.instruction)
            : skill.builtin
              ? writingSkillInstruction(
                  t,
                  { id: skill.builtin, instruction: skill.instruction },
                  action,
                )
              : instruction.trim(),
        preferences: preferences.request,
        selectedText: capacity.plan.selectedText,
        taskContext: capacity.plan.contexts[0],
        history: history.length ? history : undefined,
        responseFormat:
          (skillDraft?.format === "draft" ||
            (action === "comment" && skill.custom?.format === "draft")) &&
          !folderDocuments
            ? "draft"
            : action === "comment" || folderDocuments
              ? undefined
              : "replacement",
        folderDocuments,
        folderWriteTargets: folderBatch ? writeTargets : undefined,
      },
      action,
      scope,
      searchFolder,
      callLimit: showCallPlan ? callLimit.limit : undefined,
      seen: new Set(),
    };
    if (placement === "inline") origin.editor.focus();
    await runTask(
      task,
      recipient,
      skillDraft
        ? undefined
        : () => {
            setInstruction("");
            setActionOverride(null);
            setAllowedFolder(null);
            setFolderAuthorization(undefined);
            callLimit.setValue("");
          },
      toolPicker.plan,
    );
  }

  async function runTask(
    task: Task,
    connection: WritingRecipient,
    onSavedRequest?: () => void,
    tool?: WritingToolPlan,
  ) {
    if (controller.current || checkingDisk.current) return false;
    if (task.request.folderDocuments && !isTaskCopyRecipient(connection)) return false;
    if (
      hasTaskImages(
        ...(task.fixedRequests?.map(({ taskContext }) => taskContext) ??
          task.plan?.contexts ?? [task.request.taskContext]),
      ) &&
      !visionFor(connection)?.verified
    ) {
      setError("visionRequired");
      return false;
    }
    const running = new AbortController();
    const { signal } = running;
    controller.current = running;
    taskRunning.current = true;
    toolPicker.clear();
    const recipient = labelFor(connection);
    const entry = { id: crypto.randomUUID(), task, recipientId: connection.id, recipient };
    const submitted = {
      id: entry.id,
      alternativeTo: task.alternativeTo,
      instruction: task.authorInstruction ?? task.request.instruction,
      skillInstruction:
        task.authorInstruction && !task.alternativeTo ? task.request.instruction : undefined,
      preferences: task.request.preferences,
      material: task.request.selectedText ?? task.request.taskContext?.currentDraft?.text,
      context: task.request.taskContext,
      searchFolder: task.searchFolder ?? undefined,
      recipient,
      recipientId: connection.id,
    };
    const editing = task.action !== "comment";
    const fileEdit =
      (editing || task.request.responseFormat === "draft") && isTaskCopyRecipient(connection);
    let text = "";
    let approved: NamedMaterial[] =
      task.fixedRequests?.flatMap(({ taskContext }) =>
        (taskContext?.materialDecisions ?? []).flatMap((decision) =>
          decision.outcome === "allowed" ? [decision.material] : [],
        ),
      ) ?? [];
    let status: AttemptStatus;
    let trialReply: WritingReply | undefined;
    let finalReplacement: string | undefined;
    let completedCopy: string | undefined;
    let folderChanges: Turn["folderChanges"];
    let ignoredChanges: boolean | undefined;
    let capacityRejected = false;
    const dispatched: WritingRequest[] = [];
    let localOffline = false;
    setRetryId("");
    setBaselineId(null);
    setError(null);
    setAttempt({ ...entry, approved, status: "working", partial: "" });

    const taskTitle = title || submitted.instruction;
    if (task.trial) {
      setTrialResult(undefined);
    } else if (temporary) {
      pending.current = submitted;
      setTitle(taskTitle);
    } else if (title) {
      pending.current = submitted;
      persist();
    } else {
      pending.current = submitted;
      try {
        const record = snapshot(taskTitle);
        await writeTaskCheckpoint(platform.writingTasks, () =>
          platform.writingTasks.create(record),
        );
        savedAt.current = record.updatedAt;
      } catch {
        pending.current = undefined;
        controller.current = null;
        taskRunning.current = false;
        if (mounted.current) {
          setAttempt(attempt);
          setSaveFailed(true);
        }
        return false;
      }
      if (!mounted.current) return false;
      setTitle(taskTitle);
      setSaveFailed(false);
      onSaved();
    }
    let sentContext = submitted.context;
    try {
      if (!task.trial && temporary && connection.kind === "agent") {
        temporaryAgentCopy.current = true;
        await platform.writingTasks.createTemporary(origin.id);
      }
      const result = await materialRequests.send(
        (request, options) => {
          const { currentDraft, ...context } = request.taskContext ?? {};
          if (!fileEdit && task.documentBaseline !== undefined && currentDraft) {
            return connection.send(
              { ...request, selectedText: currentDraft.text, taskContext: context },
              options,
            );
          }
          return connection.send(request, options);
        },
        task.request,
        recipient,
        task.searchFolder,
        {
          taskId: task.trial ? undefined : origin.id,
          signal,
          plan: task.plan,
          callLimit: task.callLimit,
          tool,
          fixedRequests: task.fixedRequests,
          onDispatch: (request, batch) => {
            dispatched[batch] = request;
          },
          onContext: (context) => {
            if (task.trial) return;
            sentContext = context;
            pending.current = { ...submitted, ...pending.current, context };
            persist(taskTitle);
          },
          onApproval: (completed) => {
            text = completed;
            setAttempt({ ...entry, approved, status: "approval", partial: "" });
          },
          onPause: (completed) => {
            text = completed;
            if (!task.trial) {
              pending.current = {
                ...submitted,
                context: sentContext,
                partial: completed,
                toolOutcome: toolApproval.result(),
              };
              persist(taskTitle);
            }
            setAttempt({ ...entry, approved, status: "paused", partial: completed });
          },
          onResume: (decision, completed) => {
            text = completed;
            if (decision?.outcome === "allowed") approved = [...approved, decision.material];
            if (!signal.aborted)
              setAttempt({ ...entry, approved, status: "working", partial: text });
          },
          onProgress: (progress) => {
            if (signal.aborted) return;
            text = progress;
            setAttempt({ ...entry, approved, status: "working", partial: text });
          },
        },
      );
      text =
        task.request.responseFormat === "draft" ? (result.taskCopy ?? result.text) : result.text;
      ignoredChanges = result.ignoredChanges;
      status = signal.aborted ? "stopped" : replyStatus(result);
      if (
        !task.trial &&
        (status === "complete" || result.fileChanges?.length) &&
        origin.folder &&
        task.request.folderDocuments &&
        task.folderPaths
      ) {
        folderChanges = planFolderChanges(
          origin.folder,
          task.request.folderDocuments,
          result.fileChanges ?? [],
          task.folderPaths,
          dialect,
          task.request.folderWriteTargets,
          task.folderDiskBaselines,
        );
        if (status === "complete" && task.action === "direct" && task.request.folderWriteTargets) {
          writingBatch.current = true;
          try {
            folderChanges = await runFolderBatch({
              platform,
              store,
              root: origin.folder,
              turn: {
                ...submitted,
                reply: text,
                context: sentContext,
                toolOutcome: toolApproval.result(),
                method: task.method,
                direct: true,
                ignoredChanges,
                folderChanges,
                status: "interrupted",
              },
              turnIndex: turns.length,
              operation: "write",
              signal,
              checkpoint: temporary
                ? undefined
                : (journal) => journalFolderMutation(taskTitle, journal),
            });
            finishedBatch.current = folderChanges;
            setFolderRevision((revision) => revision + 1);
          } finally {
            writingBatch.current = false;
          }
        }
      }
      if (task.trial) trialReply = result;
      else if (editing && !task.request.folderDocuments)
        completedCopy = result.taskCopy ?? undefined;
      if (editing && status === "complete" && !task.request.folderDocuments)
        finalReplacement = replacementFromReply(result);
    } catch (problem) {
      status = failureStatus(problem, signal);
      capacityRejected = !signal.aborted && !!task.plan && isMaterialCapacityError(problem);
      localOffline =
        status === "interrupted" &&
        connection.kind === "model" &&
        isLocalModelOffline(connection.endpoint, problem);
      if (mounted.current) {
        if (capacityRejected) capacity.reject(recipient);
        else if (status === "failed") reportSendError(problem);
      }
    }
    if (!mounted.current) return false;

    if (task.trial) {
      setTrialResult({
        status: signal.aborted ? "stopped" : status,
        text: trialReply?.taskCopy ?? finalReplacement ?? text,
        files: trialReply?.fileChanges,
      });
      setAttempt(attempt);
      controller.current = null;
      taskRunning.current = false;
      return status === "complete" && !signal.aborted;
    }

    if (!capacityRejected && !localOffline) onSavedRequest?.();
    else if (onSavedRequest) setActionOverride(task.action);
    if (signal.aborted) status = "stopped";
    const canApplyDirectly =
      status === "complete" && task.action === "direct" && task.seen.size === 0;
    const progress = splitWritingProgress(text, editing && !fileEdit);
    const replacement =
      status === "complete" ? finalReplacement : (completedCopy ?? progress.replacement);
    const hasFinishedReply = status === "complete" || status === "callLimit";
    const partial = hasFinishedReply ? "" : progress.partial;
    const edits =
      replacement === undefined
        ? undefined
        : selectionEdits(
            task.rewrite?.current ?? task.documentBaseline ?? origin.text,
            replacement,
          );
    const newEdits = edits?.filter((edit) => {
      const key = editKey(edit);
      if (task.seen.has(key)) return false;
      task.seen.add(key);
      return true;
    });
    const rewrite = task.rewrite;
    if (rewrite) {
      setTurns((previous) =>
        previous.map((turn, index) =>
          index === rewrite.index
            ? {
                ...turn,
                suggestions: turn.suggestions?.map((suggestion, position) => {
                  if (
                    position !== rewrite.position ||
                    reviewStatus(suggestion, origin.editor.getText()) !== "preview"
                  )
                    return suggestion;
                  if (
                    replacement !== undefined &&
                    (newEdits?.length || (status === "complete" && edits?.length === 0))
                  ) {
                    return { ...suggestion, before: rewrite.current, after: replacement };
                  }
                  if (status !== "complete" || replacement !== undefined) return suggestion;
                  const comments = suggestion.comments ?? [];
                  return {
                    ...suggestion,
                    comments: [
                      ...comments,
                      { id: comments.length, instruction: task.request.instruction, reply: text },
                    ],
                  };
                }),
              }
            : turn,
        ),
      );
    }
    let suggestions = !rewrite && newEdits ? preview(newEdits, task.documentBaseline) : undefined;
    if (canApplyDirectly && suggestions?.length) {
      try {
        suggestions = await applyDirectly(suggestions, signal);
      } catch {
        // The proposal remains available for comparison if the disk cannot be refreshed.
      }
    }
    if (!mounted.current) return false;
    if (signal.aborted) status = "stopped";
    pending.current = undefined;
    if (partial || (!rewrite && (!capacityRejected || replacement !== undefined)))
      setTurns((previous) => [
        ...previous,
        {
          ...submitted,
          baseline:
            status === "complete" && dispatched.length && !task.alternativeTo
              ? { scope: task.scope, requests: dispatched }
              : undefined,
          context: sentContext,
          toolOutcome: toolApproval.result(),
          method: task.method,
          reply: rewrite ? "" : hasFinishedReply ? (replacement ?? text) : (replacement ?? ""),
          direct: task.action === "direct",
          ignoredChanges,
          folderChanges,
          suggestions,
          status,
          partial,
        },
      ]);
    else if (!rewrite) persist(taskTitle);
    setAttempt({
      ...entry,
      task: {
        ...task,
        fixedRequests:
          task.fixedRequests ??
          (dispatched.length === (task.plan?.contexts.length ?? 1) ? dispatched : undefined),
      },
      approved,
      status,
      partial: "",
      newDecisions: (suggestions ?? folderChanges)?.filter(({ status }) => status === "preview")
        .length,
      folderChangeCount: folderChanges?.filter(({ status }) =>
        task.action === "direct" ? status === "applied" : status !== "outside",
      ).length,
      capacityRejected,
      localOffline,
    });
    controller.current = null;
    taskRunning.current = false;
    if (status === "complete" && task.alternativeTo && isVisible.current) {
      setPlacement("sidebar");
      setComparisonId(entry.id);
    }
    return status === "complete";
  }

  const attemptConnection = recipients.find(({ id }) => id === attempt?.recipientId);
  const progress = splitWritingProgress(
    attempt?.partial ?? "",
    attempt?.task.action !== "comment" &&
      !(attemptConnection?.kind === "agent" && attemptConnection.access === "taskCopy"),
  );
  const task = attempt?.task;
  const replacement = progress.replacement;
  const currentEdits = useMemo(
    () =>
      replacement === undefined
        ? []
        : selectionEdits(
            task?.rewrite?.current ?? task?.documentBaseline ?? origin.text,
            replacement,
          ),
    [task, replacement, origin.text],
  );
  const distinct = task ? new Set([...task.seen, ...currentEdits.map(editKey)]).size : 0;
  const count = attempt?.folderChangeCount ?? (task?.rewrite ? Number(distinct > 0) : distinct);
  const stop = () => controller.current?.abort();
  const status = attempt?.status;
  const pause = materialRequests.paused;
  const sendingTo = attempt?.recipient;
  const pendingApproval = materialRequests.pending ?? toolApproval.pending;
  const decisions = turns.reduce(
    (total, turn) =>
      total +
      ((turn.suggestions ?? turn.folderChanges)?.filter(({ status }) => status === "preview")
        .length ?? 0),
    Number(!!pendingApproval || !!pause),
  );
  const materials = task
    ? [
        t(`writing.scope.${task.scope}`),
        ...writingMaterialNames(task.request),
        ...(attempt?.approved.map(({ name }) => name) ?? []),
        ...(pendingApproval ? [pendingApproval.name] : []),
      ].join(" · ")
    : "";
  const report = useMemo(
    () =>
      status && sendingTo && !attempt.task.trial
        ? {
            id: origin.id,
            tabId,
            title: title || attempt.task.authorInstruction || attempt.task.request.instruction,
            name,
            folder: origin.folder,
            recipient: sendingTo,
            material: materials,
            status,
            count,
            decisions,
            background: !active || !placement,
            notice: pendingApproval
              ? {
                  id: `${attempt.id}:approval:${pendingApproval.id}`,
                  detail: pendingApproval.name,
                  decisions: 1,
                }
              : pause
                ? { id: `${attempt.id}:call:${pause.calls}`, detail: pause.recipient, decisions: 1 }
                : status === "complete"
                  ? { id: attempt.id, decisions: attempt.newDecisions }
                  : undefined,
            stop: writingAttemptBusy(status) ? () => controller.current?.abort() : undefined,
            reveal: () => {
              store.activate(tabId);
              setPlacement("sidebar");
            },
          }
        : null,
    [
      active,
      attempt,
      count,
      decisions,
      materials,
      name,
      origin,
      pause,
      pendingApproval,
      placement,
      sendingTo,
      setPlacement,
      status,
      store,
      tabId,
      title,
    ],
  );
  useWritingTask(report);
  // biome-ignore lint/correctness/useExhaustiveDependencies: document edits can move section headings.
  const sections = useMemo(() => {
    if (!focusedReview) return [];
    const parents: { level: number; text: string }[] = [];
    return origin.editor.getOutline().map(({ level, text, from }, index) => {
      while (parents.length && (parents.at(-1)?.level ?? 0) >= level) parents.pop();
      parents.push({ level, text });
      return { id: String(index), name: parents.map((heading) => heading.text).join(" › "), from };
    });
  }, [focusedReview, origin.editor, draft]);

  const canRetry =
    attempt &&
    !busy &&
    !attempt.capacityRejected &&
    attempt.status !== "complete" &&
    attempt.folderChangeCount === undefined;
  const sameConnection = canRetry && recipients.find(({ id }) => id === attempt.recipientId);
  const otherRecipients =
    canRetry && !attempt.task.alternativeTo
      ? recipients.filter(
          (candidate) =>
            candidate.id !== attempt.recipientId &&
            (!attempt.task.request.folderDocuments || isTaskCopyRecipient(candidate)),
        )
      : [];
  const otherConnection = otherRecipients.find(({ id }) => id === retryId);
  const retryHasImages =
    !!canRetry &&
    hasTaskImages(
      ...(attempt.task.fixedRequests?.map(({ taskContext }) => taskContext) ??
        attempt.task.plan?.contexts ?? [attempt.task.request.taskContext]),
    );
  const sameVision = visionFor(sameConnection || undefined);
  const otherVision = visionFor(otherConnection || undefined);
  if (!placement) return null;
  const sidebar = placement === "sidebar";
  const latest = turns.at(-1);
  const correction = instruction.trim() || latest?.instruction || "";
  const closeLabel = t(temporary ? "writing.temporary.close" : "settings.close");
  const closeButton = temporary ? (
    <button type="button" className={quietButton} onClick={close}>
      <Icon name="close" size={14} />
      {closeLabel}
    </button>
  ) : (
    <button type="button" className="mint-icon-btn" onClick={close}>
      <Icon name="close" />
      <span className="sr-only">{closeLabel}</span>
    </button>
  );
  const closeConfirmation = confirmTemporaryClose && (
    <TemporarySessionClose
      busy={busy}
      closing={closingTemporary}
      failed={temporaryCleanupFailed}
      onCancel={() => finishTemporaryClose(false)}
      onReview={
        !sidebar && latest?.suggestions?.length
          ? () => {
              finishTemporaryClose(false);
              viewChanges();
            }
          : undefined
      }
      onConfirm={() => void endTemporarySession()}
    />
  );
  if (focusedReview) {
    const entries = turns
      .flatMap((turn, index) =>
        (turn.suggestions ?? []).map((suggestion, position): ReviewEntry & { from: number } => {
          const { from, to } = suggestion.range.current();
          const located = suggestion.range.hasBoundaries();
          const sectionIndex = located
            ? sections.findLastIndex((heading) => heading.from <= from)
            : -1;
          const section = sections[sectionIndex];
          const nextSection = sections[sectionIndex + 1];
          return {
            key: `${index}:${suggestion.id}`,
            turn: index,
            position,
            from,
            before: suggestion.before,
            after: suggestion.after,
            current: currentText(suggestion, draft),
            status: reviewStatus(suggestion, draft),
            note: suggestion.note,
            spansSections: located && nextSection !== undefined && to > nextSection.from,
            section: section ?? {
              id: located ? "intro" : "unlocated",
              name: t(
                !located
                  ? "writing.review.unlocated"
                  : sections.length
                    ? "writing.review.intro"
                    : "writing.scope.document",
              ),
            },
            blocked: externalChange ? "disk" : !located ? "boundaries" : undefined,
          };
        }),
      )
      .sort((a, b) => a.from - b.from);
    const review = (
      <FocusedWritingReview
        entries={entries}
        file={name}
        path={path}
        folder={folder && (!path || isWithin(path, folder)) ? folder : path && parentPath(path)}
        tasks={platform.writingTasks}
        onOpenFile={switchReview}
        initialSelection={reviewSelection}
        onSelection={setReviewSelection}
        onCompare={({ turn, position }) => {
          const range = turns[turn]?.suggestions?.[position]?.range;
          if (!range?.hasBoundaries()) return null;
          const target = range.current();
          const surrounding = origin.editor.getComparisonBlock(target);
          if (!surrounding) return null;
          return {
            kind: surrounding.kind,
            prefix: draft.slice(surrounding.from, target.from),
            suffix: draft.slice(target.to, surrounding.to),
          };
        }}
        source={showSource}
        busy={busy}
        onSource={setShowSource}
        onLocate={({ turn, position }) => {
          const range = turns[turn]?.suggestions?.[position]?.range;
          if (range?.hasBoundaries()) {
            const { from, to } = range.current();
            origin.editor.setSelection({ anchor: from, head: to, scrollIntoView: "start" });
          }
        }}
        onDecide={({ turn, position, current }, accept) => {
          const suggestion = turns[turn]?.suggestions?.[position];
          return suggestion
            ? decide(turn, position, suggestion, accept ? current : undefined, true)
            : Promise.resolve(false);
        }}
        onAcceptSection={acceptSection}
        onRestore={({ turn, position }) => updateSuggestion(turn, position, { status: "preview" })}
        onComment={({ turn, position }, note) => updateSuggestion(turn, position, { note })}
        onClose={() => closeFocusedReview()}
      />
    );
    return (
      <>
        {review}
        {closeConfirmation}
      </>
    );
  }
  if (
    !sidebar &&
    !busy &&
    (latest?.status ?? "complete") === "complete" &&
    latest?.direct &&
    latest.suggestions?.length
  ) {
    const { suggestions } = latest;
    const applied = suggestions.filter((suggestion) => isApplied(suggestion, draft)).length;
    const pending = suggestions.filter((item) => reviewStatus(item, draft) === "preview").length;
    const summary =
      pending === 0 && applied === 0
        ? t("writing.edit.noneApplied")
        : applied === 1 && pending === 0
          ? t("writing.edit.applied")
          : t("writing.edit.summary", { applied: String(applied), pending: String(pending) });
    return (
      <section
        aria-label={t("writing.ask")}
        className="mint-popover absolute right-3 bottom-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 border border-(--mint-line) p-1.5 ps-3 text-[13px]"
      >
        <Icon name="check" className="shrink-0 text-(--mint-success-fg)" />
        <span role="status" className="me-1.5 font-medium">
          {summary}
        </span>
        <WritingToolOutcome outcome={latest.toolOutcome} />
        <button type="button" className="mint-btn mint-btn-sm" onClick={viewChanges}>
          {t("writing.viewChanges")}
        </button>
        {pending > 0 && (
          <button type="button" className={quietButton} onClick={() => openFocusedReview()}>
            {t("writing.review.title")}
          </button>
        )}
        {applied > 0 && (
          <button
            type="button"
            className={quietButton}
            onClick={() => void revertEdits(suggestions)}
          >
            <Icon name="undo" size={14} />
            {t("writing.edit.undoDirect")}
          </button>
        )}
        {latest.baseline && latest.id && recipients.some(({ id }) => id !== latest.recipientId) && (
          <button
            type="button"
            className={quietButton}
            onClick={() => {
              if (latest.id) openBaseline(latest.id);
            }}
          >
            {t("writing.compare.retry")}
          </button>
        )}
        {closeButton}
        {closeConfirmation}
      </section>
    );
  }
  const Container = sidebar ? "aside" : "section";
  const messages = sidebar ? turns : turns.slice(-1);
  const taskEdits = sidebar ? turns.flatMap((turn) => turn.suggestions ?? []) : [];

  function renderReplyExcerpt(reply: string, collapsed = false) {
    const actions = <ReplyExcerpt reply={reply} origin={origin} originId={tabId} />;
    return (
      // Selecting and using a reply preserves the current pane as the cursor target.
      <fieldset className="min-w-0" onFocus={(event) => event.stopPropagation()}>
        {collapsed ? (
          <details className="mint-disclosure">
            <summary>{t("writing.reply.useExcerpt")}</summary>
            {actions}
          </details>
        ) : (
          actions
        )}
      </fieldset>
    );
  }

  function renderSentContext(
    context: TaskContext | undefined,
    searchFolder?: string,
    documents?: WritingRequest["folderDocuments"],
  ) {
    if (!context && !documents?.length) return null;
    const materials = [
      ...(documents?.map(({ path, text }) => ({ name: path, text })) ?? []),
      ...contextMaterials(context),
    ];
    return (
      <fieldset className="mint-hint min-w-0">
        <legend className="mint-label p-0">{t("writing.tasks.sentContext")}</legend>
        {context?.folderSearch && (
          <p className="wrap-anywhere">
            {t("writing.tasks.searchedFolder", { folder: searchFolder ?? "" })}
          </p>
        )}
        {materials.map((material, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: A turn keeps its original material order, including duplicates.
          <details key={`${index}:${material.name}`} className="mint-disclosure wrap-anywhere">
            <summary>{materialLabel(material, t)}</summary>
            <MaterialPreview material={material} />
          </details>
        ))}
        {context?.materialDecisions?.map((decision) =>
          decision.outcome === "skipped" ? (
            <p key={decision.name}>{t("writing.tasks.skippedMaterial", { name: decision.name })}</p>
          ) : null,
        )}
      </fieldset>
    );
  }

  function renderSentHistory(history: WritingRequest["history"]) {
    if (!history?.length) return null;
    return (
      <details className="mint-disclosure mint-hint">
        <summary>{t("writing.compare.history")}</summary>
        {history.map(({ instruction, reply }, position) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: The outgoing messages are in send order.
          <div key={position} className="whitespace-pre-wrap wrap-anywhere ps-3.5 pb-1">
            <p className="font-medium">{instruction}</p>
            <p>{reply}</p>
          </div>
        ))}
      </details>
    );
  }

  function renderWriteTargets(targets: readonly string[]) {
    if (!targets.length) return null;
    return (
      <ul aria-label={t("writing.folder.authorizedFiles")} className="mint-hint list-disc ps-5">
        {targets.map((path) => (
          <li key={path} className="wrap-anywhere">
            {path}
          </li>
        ))}
      </ul>
    );
  }

  async function changeFolderBatch(
    turn: Turn,
    index: number,
    operation: "write" | "revert",
    position?: number,
  ) {
    if (checkingDisk.current || controller.current || !origin.folder || !turn.folderChanges) return;
    checkingDisk.current = true;
    writingBatch.current = true;
    taskRunning.current = true;
    setFolderWriting(true);
    try {
      const changes = await runFolderBatch({
        platform,
        store,
        root: origin.folder,
        turn: { ...turn, suggestions: undefined },
        turnIndex: index,
        operation,
        position,
        checkpoint: temporary ? undefined : (journal) => journalFolderMutation(title, journal),
      });
      finishedBatch.current = changes;
      setTurns((previous) =>
        previous.map((item, turnIndex) =>
          turnIndex === index ? { ...item, folderChanges: changes } : item,
        ),
      );
      setFolderRevision((revision) => revision + 1);
    } finally {
      writingBatch.current = false;
      checkingDisk.current = false;
      taskRunning.current = false;
      setFolderWriting(false);
    }
  }

  function renderTurnContent(turn: Turn, index: number, inComparison = false) {
    const canRewrite = !loading && recipients.some(({ id }) => id === turn.recipientId);
    const { suggestions } = turn;
    return (
      <>
        <WritingToolOutcome outcome={turn.toolOutcome} />
        {turn.folderChanges && origin.folder && (
          <FolderWritingReview
            root={origin.folder}
            changes={turn.folderChanges}
            platform={platform}
            source={showSource}
            busy={busy}
            batch={turn.direct}
            retry={() => changeFolderBatch(turn, index, "write")}
            revert={(position) => changeFolderBatch(turn, index, "revert", position)}
            decide={(position, status) =>
              setTurns((previous) =>
                previous.map((item, turnIndex) =>
                  turnIndex === index
                    ? {
                        ...item,
                        folderChanges: item.folderChanges?.map((change, fileIndex) =>
                          fileIndex === position
                            ? {
                                ...change,
                                status,
                                result: undefined,
                                undoResult: undefined,
                                current: undefined,
                              }
                            : change,
                        ),
                      }
                    : item,
                ),
              )
            }
          />
        )}
        {suggestions?.length ? (
          suggestions.map((suggestion, position) => {
            const status = reviewStatus(suggestion, draft);
            const pending = status === "preview";
            const revertible = !pending && canRevert(suggestion);
            const current = pending || revertible ? currentText(suggestion, draft) : "";
            const conflict = pending && current !== suggestion.before;
            const located = suggestion.range.hasBoundaries();
            const reverted = revertible && located && current === suggestion.before;
            const revertConflict =
              revertible && !reverted && (!located || current !== suggestion.appliedText);
            const blocked = externalChange ? "disk" : !located ? "boundaries" : undefined;
            return (
              <ProposedSelectionEdit
                key={suggestion.id}
                label={t("writing.edit.position", {
                  index: String(position + 1),
                  total: String(suggestions.length),
                })}
                before={suggestion.before}
                after={suggestion.appliedText ?? suggestion.after}
                status={reverted ? "reverted" : status}
                showAppliedComparison={revertible}
                source={showSource}
                current={conflict || revertConflict ? current : undefined}
                blocked={pending || (revertible && !reverted) ? blocked : undefined}
                busy={busy}
                recipient={turn.recipient}
                conversation={
                  <>
                    {suggestion.note && (
                      <p className="whitespace-pre-wrap wrap-anywhere">{suggestion.note}</p>
                    )}
                    {suggestion.comments?.map(({ id, instruction, reply }) => (
                      <div key={id} className="space-y-1 border-s-2 border-(--mint-line) ps-2.5">
                        <p className="font-medium">{instruction}</p>
                        {renderReplyExcerpt(reply)}
                      </div>
                    ))}
                  </>
                }
                onApply={
                  blocked || !pending
                    ? undefined
                    : () => void decide(index, position, suggestion, current, inComparison)
                }
                onDiscard={pending ? () => void decide(index, position, suggestion) : undefined}
                onRestore={
                  status === "discarded"
                    ? () => updateSuggestion(index, position, { status: "preview" })
                    : undefined
                }
                onRevert={
                  revertible && !reverted && !blocked
                    ? () => void revertEdits([suggestion], current)
                    : undefined
                }
                onKeepCurrent={revertConflict ? () => keepCurrent(suggestion.range) : undefined}
                onRewrite={
                  blocked || !pending || !canRewrite
                    ? undefined
                    : (prompt) => rewrite(index, position, turn, suggestion, current, prompt)
                }
              />
            );
          })
        ) : suggestions ? (
          <p className="mint-hint">{t("writing.edit.unchanged")}</p>
        ) : null}
        {turn.partial && (
          <div className="space-y-1">
            <p className="mint-label">{t("writing.task.partial")}</p>
            <pre className={`mint-prose max-h-60 ${quotedText}`}>{turn.partial}</pre>
          </div>
        )}
        {!!turn.sourcePassages?.length && (
          <SourcePassageReview
            draft={turn.reply}
            passages={turn.sourcePassages}
            editor={turn.direct ? origin.editor : undefined}
            context={turn.context}
            platform={platform}
            recipients={recipients.map((recipient) => ({
              ...recipient,
              label: labelFor(recipient),
              agentAccess: recipient.kind === "agent" ? recipient.access : undefined,
            }))}
            originalRecipient={turn.recipientId}
          />
        )}
        {turn.ignoredChanges && (
          <p role="status" className="mint-notice">
            {t("agent.taskCopyIgnored")}
          </p>
        )}
        {!!turn.reply &&
          (turn.folderChanges ? (
            <p className="mint-prose">{turn.reply}</p>
          ) : (
            renderReplyExcerpt(turn.reply, suggestions !== undefined)
          ))}
      </>
    );
  }

  function openBaseline(id: string) {
    setRetryId("");
    comparisonLimit.setValue("");
    setBaselineId((previous) => (previous === id ? null : id));
    viewChanges();
  }

  function renderBaselineRetry(turn: Turn) {
    if (!turn.id || !turn.baseline || turn.alternativeTo) return null;
    const { id, baseline } = turn;
    const first = baseline.requests[0];
    const folderCopy = first?.folderDocuments !== undefined;
    const alternatives = recipients.filter(
      (candidate) =>
        candidate.id !== turn.recipientId && (!folderCopy || isTaskCopyRecipient(candidate)),
    );
    if (!alternatives.length) return null;
    const connection = alternatives.find(({ id }) => id === retryId);
    const hasImages = hasTaskImages(...baseline.requests.map(({ taskContext }) => taskContext));
    const check = visionFor(connection);
    return (
      <>
        <button
          type="button"
          className={quietButton}
          disabled={busy || loading}
          aria-expanded={baselineId === id}
          onClick={() => openBaseline(id)}
        >
          {t("writing.compare.retry")}
        </button>
        {baselineId === id && sidebar && first && (
          <fieldset className="mint-fieldset space-y-2">
            <legend>{t("writing.compare.retry")}</legend>
            <p className="whitespace-pre-wrap wrap-anywhere">{turn.instruction}</p>
            {turn.preferences && <AppliedWritingPreferences preferences={turn.preferences} />}
            <label className="mint-label grid gap-1">
              {t("writing.task.retryConnection")}
              <select
                className="mint-field"
                value={retryId}
                onChange={(event) => setRetryId(event.target.value)}
              >
                <option value="">{t("writing.chooseRecipient")}</option>
                {alternatives.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {labelFor(candidate)}
                  </option>
                ))}
              </select>
            </label>
            {connection && (
              <>
                <WritingCallPlan
                  recipient={labelFor(connection)}
                  requests={baseline.requests}
                  limit={comparisonLimit}
                  folderFileCount={first.folderDocuments?.length}
                  fixed
                />
                {renderAgentAccess(connection)}
                <p className="mint-hint">
                  {t(
                    first.responseFormat === "replacement" || folderCopy
                      ? "writing.preview"
                      : "writing.comment",
                  )}
                  {" · "}
                  {t(`writing.scope.${baseline.scope}`)}
                </p>
                {renderWriteTargets(first.folderWriteTargets ?? [])}
                {first.selectedText !== undefined && (
                  <details className="mint-disclosure mint-hint">
                    <summary>{t("writing.scope.selection")}</summary>
                    <pre className={`max-h-24 ps-3.5 ${quotedText}`}>{first.selectedText}</pre>
                  </details>
                )}
                {baseline.requests.map(
                  ({ taskContext, instruction, history, folderDocuments }, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: The saved requests are in fixed send order.
                    <div key={index} className="space-y-1">
                      {baseline.requests.length > 1 && (
                        <p className="mint-label">
                          {t("materials.capacity.batchNumber", {
                            number: String(index + 1),
                            count: String(baseline.requests.length),
                          })}
                        </p>
                      )}
                      {renderSentContext(taskContext, turn.searchFolder, folderDocuments)}
                      {instruction !== turn.instruction && (
                        <details className="mint-disclosure mint-hint">
                          <summary>{t("writing.compare.instructions")}</summary>
                          <pre className={`max-h-32 ps-3.5 ${quotedText}`}>{instruction}</pre>
                        </details>
                      )}
                      {renderSentHistory(history)}
                    </div>
                  ),
                )}
                {hasImages && check && <VisionControl check={check} />}
                {hasImages && !check && (
                  <p role="alert" className="mint-notice mint-notice-error">
                    {t("materials.visionRequired")}
                  </p>
                )}
                <button
                  type="button"
                  className="mint-btn mint-btn-primary mint-btn-wrap min-w-0 shrink"
                  disabled={
                    busy ||
                    loading ||
                    comparisonLimit.invalid ||
                    (hasImages && !check?.verified) ||
                    (folderCopy && !folderPaths)
                  }
                  onClick={() =>
                    void runTask(
                      {
                        request: first,
                        authorInstruction: turn.instruction,
                        folderPaths: folderCopy ? folderPaths : undefined,
                        documentBaseline:
                          baseline.scope === "document" && first.responseFormat === "replacement"
                            ? first.taskContext?.currentDraft?.text
                            : undefined,
                        action:
                          first.responseFormat === "replacement" || folderCopy
                            ? "preview"
                            : "comment",
                        scope: baseline.scope,
                        searchFolder: turn.searchFolder ?? null,
                        seen: new Set(),
                        alternativeTo: id,
                        fixedRequests: baseline.requests,
                        callLimit: comparisonLimit.limit,
                      },
                      connection,
                    )
                  }
                >
                  {t("writing.compare.send", { recipient: labelFor(connection) })}
                </button>
              </>
            )}
          </fieldset>
        )}
      </>
    );
  }

  function renderAgentAccess(candidate: WritingRecipient) {
    if (candidate.kind !== "agent") return null;
    return (
      <p className="mint-notice mint-notice-warn text-xs">
        {t("agent.processAccess")} {t(`agent.${candidate.access}Access`)}{" "}
        {t(candidate.access === "taskCopy" ? "agent.taskCopyTools" : "agent.tools")}{" "}
        {t(candidate.access === "taskCopy" ? "agent.taskCopyLogin" : "agent.usesLogin")}
      </p>
    );
  }

  const alternateIndex = turns.findIndex((turn) => turn.id === comparisonId);
  const alternate = turns[alternateIndex];
  const originalIndex = turns.findIndex((turn) => turn.id && turn.id === alternate?.alternativeTo);
  const original = turns[originalIndex];
  return (
    <Container
      ref={review}
      tabIndex={-1}
      aria-label={t(sidebar ? "writing.title" : "writing.ask")}
      className={`mint-scroll z-10 flex flex-col gap-3 overflow-auto p-3 text-[13px] ${
        sidebar
          ? "min-h-0 min-w-0 border-t border-(--mint-line) bg-(--mint-bg) md:border-s md:border-t-0"
          : "mint-popover absolute right-3 bottom-3 max-h-[70%] w-[min(36rem,calc(100%-1.5rem))] border border-(--mint-line)"
      }`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !confirmTemporaryClose && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          close();
        }
      }}
      onScroll={(event) => {
        if (event.target !== event.currentTarget) return;
        reviewScroll.current = event.currentTarget.scrollTop;
        queueReadingSave();
      }}
    >
      <header className="-my-0.5 flex flex-wrap items-center justify-between gap-2">
        <span ref={heading} tabIndex={-1} className="flex items-center gap-1.5 font-medium">
          <Icon name="textCursor" size={14} className="text-(--mint-accent)" />
          {t(sidebar ? "writing.title" : "writing.ask")}
        </span>
        <div className="flex items-center gap-1">
          {temporary && (
            <span className="mint-badge mint-badge-accent">{t("writing.temporary.label")}</span>
          )}
          {title && !temporary && (
            <button type="button" className={quietButton} onClick={onTasks}>
              <Icon name="history" size={14} />
              {t("writing.tasks")}
            </button>
          )}
          {closeButton}
        </div>
      </header>
      {sidebar && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <span className="mint-hint flex min-w-0 items-center gap-1.5">
            <Icon name={origin.folder ? "folder" : "file"} size={14} className="shrink-0" />
            {origin.folder ? t("writing.tasks.folder", { folder: origin.folder }) : name}
          </span>
          {!origin.folder && origin.text && (
            <>
              <button type="button" className={quietButton} onClick={locate}>
                <Icon name="locate" size={14} />
                {t("writing.locate")}
              </button>
              <pre
                className={`max-h-24 basis-full border-s-2 border-(--mint-accent) ps-3 text-[12.5px] text-(--mint-muted) ${quotedText}`}
              >
                {origin.text}
              </pre>
            </>
          )}
        </div>
      )}
      {taskEdits.some((suggestion) => isApplied(suggestion, draft)) && (
        <button
          type="button"
          className="mint-btn self-start"
          disabled={busy}
          onClick={() => void revertEdits(taskEdits)}
        >
          <Icon name="undo" size={14} />
          {t("writing.edit.revertAll")}
        </button>
      )}
      {sidebar && attempt && (
        <WritingTaskMaterials
          request={attempt.task.request}
          approved={attempt.approved}
          folder={attempt.task.searchFolder}
        />
      )}
      {messages.some((turn) => turn.suggestions?.length || turn.folderChanges?.length) && (
        <div className="flex flex-wrap items-center gap-2">
          {messages.some((turn) => turn.suggestions?.length) && (
            <button type="button" className="mint-btn" onClick={() => openFocusedReview()}>
              {t("writing.review.title")}
            </button>
          )}
          <label className="mint-hint flex items-center gap-1.5">
            <input
              type="checkbox"
              className="mint-check"
              checked={showSource}
              onChange={(event) => setShowSource(event.target.checked)}
            />
            {t("writing.edit.source")}
          </label>
        </div>
      )}
      <div aria-live="polite" className="space-y-4">
        {messages.map((turn, position) => {
          const index = sidebar ? position : turns.length - 1;
          return (
            <article key={index} className="space-y-1.5">
              {sidebar && (
                <details
                  className={`mint-disclosure py-0.5 [&>summary]:font-normal [&>summary]:text-(--mint-fg) [&>summary]:text-[13px] ${authorBubble}`}
                >
                  <summary>{turn.instruction}</summary>
                  <p className="mint-hint">{turn.recipient}</p>
                  {turn.material !== undefined && (
                    <pre className={`mint-hint max-h-24 pb-1 ${quotedText}`}>{turn.material}</pre>
                  )}
                </details>
              )}
              {sidebar && renderSentContext(turn.context, turn.searchFolder)}
              {!!turn.preferences?.length && (
                <details className="mint-disclosure mint-hint">
                  <summary>{t("writing.preference.used")}</summary>
                  <AppliedWritingPreferences preferences={turn.preferences} />
                </details>
              )}
              {renderTurnContent(turn, index)}
              {renderBaselineRetry(turn)}
              {(turn.status === "complete" || !turn.status) &&
                (turn.reply || turn.suggestions?.length || turn.folderChanges?.length) && (
                  <button
                    type="button"
                    className={quietButton}
                    disabled={busy || !!skillDraft}
                    onClick={() => startSkillDraft(turn)}
                  >
                    {t("writing.skill.saveAs")}
                  </button>
                )}
              {turn.alternativeTo && turn.id && turn.status === "complete" && (
                <button
                  type="button"
                  className="mint-btn mint-btn-sm"
                  onClick={() => setComparisonId(turn.id ?? null)}
                >
                  <Icon name="columns" size={14} />
                  {t("writing.compare.open")}
                </button>
              )}
            </article>
          );
        })}
        {sidebar && restored && pending.current && !busy && (
          <article className="space-y-1.5">
            <p className={`py-1.5 ${authorBubble}`}>{pending.current.instruction}</p>
            <p className="mint-hint">{pending.current.recipient}</p>
            {pending.current.material !== undefined && (
              <pre className={`mint-hint max-h-24 ${quotedText}`}>{pending.current.material}</pre>
            )}
            {renderSentContext(pending.current.context, pending.current.searchFolder)}
            <WritingToolOutcome outcome={pending.current.toolOutcome} />
            {pending.current.partial && renderReplyExcerpt(pending.current.partial)}
          </article>
        )}
        {attempt?.status === "working" && (
          <>
            <p className="mint-working">{t("writing.task.working")}</p>
            {progress.partial && (
              <pre className={`mint-prose max-h-60 ${quotedText}`}>{progress.partial}</pre>
            )}
          </>
        )}
        {canRetry && (
          <p role="status" className="mint-badge mint-badge-warn">
            {t(`writing.task.${attempt.status}`)}
          </p>
        )}
        {sidebar &&
          !busy &&
          task &&
          (task.callLimit !== undefined ||
            task.scope === "document" ||
            task.scope === "folder" ||
            task.alternativeTo ||
            (materialRequests.usage?.reportedCalls ?? 0) > 1) && (
            <WritingReportedUsage usage={materialRequests.usage} />
          )}
      </div>
      {busy && (
        <button type="button" className="mint-btn self-start" onClick={stop}>
          <Icon name="stop" size={14} />
          {t("writing.task.stop")}
        </button>
      )}
      {canRetry && (
        <div className="mint-panel flex flex-wrap items-end gap-2">
          {attempt.localOffline && (
            <p role="alert" className="mint-notice mint-notice-error basis-full">
              {t("writing.localOffline")}
            </p>
          )}
          {retryHasImages && sameVision && !sameVision.verified && (
            <VisionControl check={sameVision} />
          )}
          {renderWriteTargets(attempt.task.request.folderWriteTargets ?? [])}
          <button
            type="button"
            className="mint-btn mint-btn-primary"
            disabled={!sameConnection || busy || (retryHasImages && !sameVision?.verified)}
            onClick={() => sameConnection && void runTask(attempt.task, sameConnection)}
          >
            {t("writing.task.retry")}
          </button>
          <WritingRetryEstimate usage={materialRequests.usage} />
          <p className="mint-hint basis-full">
            {[
              t(`writing.scope.${attempt.task.scope}`),
              ...writingMaterialNames(attempt.task.request),
              attempt.task.searchFolder,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {attempt.task.request.preferences && (
            <div className="mint-hint basis-full">
              <AppliedWritingPreferences preferences={attempt.task.request.preferences} />
            </div>
          )}
          {otherRecipients.length > 0 && (
            <>
              <label className="mint-label grid min-w-0 gap-1">
                {t("writing.task.retryConnection")}
                <select
                  className="mint-field"
                  value={retryId}
                  onChange={(event) => setRetryId(event.target.value)}
                >
                  <option value="">{t("writing.chooseRecipient")}</option>
                  {otherRecipients.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {labelFor(candidate)}
                    </option>
                  ))}
                </select>
              </label>
              {attempt.task.plan && otherConnection && (
                <MaterialPlanPreview
                  plan={
                    attempt.task.fixedRequests
                      ? {
                          ...attempt.task.plan,
                          contexts: attempt.task.fixedRequests.map(
                            ({ taskContext }) => taskContext,
                          ),
                        }
                      : attempt.task.plan
                  }
                  recipient={labelFor(otherConnection)}
                />
              )}
              {otherConnection && (
                <>
                  {renderAgentAccess(otherConnection)}
                  {renderWriteTargets(attempt.task.request.folderWriteTargets ?? [])}
                  {renderSentContext(undefined, undefined, attempt.task.request.folderDocuments)}
                  {(attempt.task.fixedRequests ?? [attempt.task.request]).map((request, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: Requests are in send order.
                    <div key={index} className="basis-full">
                      <details className="mint-disclosure mint-hint">
                        <summary>{t("writing.compare.instructions")}</summary>
                        <pre className={`max-h-32 ps-3.5 ${quotedText}`}>{request.instruction}</pre>
                      </details>
                      {renderSentHistory(request.history)}
                    </div>
                  ))}
                </>
              )}
              {retryHasImages && otherVision && <VisionControl check={otherVision} />}
              {retryHasImages && otherConnection && !otherVision && (
                <p role="alert" className="mint-notice mint-notice-error basis-full">
                  {t("materials.visionRequired")}
                </p>
              )}
              <button
                type="button"
                className="mint-btn"
                disabled={!otherConnection || busy || (retryHasImages && !otherVision?.verified)}
                onClick={() =>
                  otherConnection &&
                  void runTask(
                    {
                      ...attempt.task,
                      action:
                        attempt.task.action === "direct" && !attempt.localOffline
                          ? "preview"
                          : attempt.task.action,
                    },
                    otherConnection,
                  )
                }
              >
                {t("writing.task.retryOther")}
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t(
            error === "agentChanged"
              ? "agent.reviewAgain"
              : error === "agentTaskCopyUnavailable"
                ? "agent.taskCopyUnavailable"
                : error === "visionRequired"
                  ? "materials.visionRequired"
                  : `writing.${error}`,
          )}
        </p>
      )}
      {saveFailed && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("writing.tasks.saveFailed")}
        </p>
      )}
      {lastSavedSkill && (
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="check" size={14} className="shrink-0 text-(--mint-success-fg)" />
          <p role="status" className="min-w-0 flex-1 text-[12.5px] wrap-anywhere">
            {t("writing.skill.saved", { id: lastSavedSkill.id })}
          </p>
          <ExportWritingSkillButton platform={platform} skill={lastSavedSkill} />
        </div>
      )}
      {skillSaveFailed && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("writing.skill.saveFailed")}
        </p>
      )}
      {skillDraft && (
        <WritingSkillEditor
          draft={skillDraft}
          onChange={(draft) => {
            setSkillDraft(draft);
            setTrialResult(undefined);
          }}
          onSave={() => void saveSkill()}
          onCancel={finishSkillDraft}
          saving={savingSkill || busy}
        />
      )}
      {!sidebar &&
      turns.length > 0 &&
      !skillDraft &&
      !attempt?.capacityRejected &&
      !attempt?.localOffline ? (
        <button
          type="button"
          className="mint-btn mint-btn-ghost self-start"
          onClick={() => setPlacement("sidebar")}
        >
          <Icon name="panelRight" size={14} />
          {t("writing.continue")}
        </button>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          onPaste={busy ? undefined : materialDropHandlers(named).onPaste}
          className={sidebar ? "mt-auto space-y-2" : "space-y-2"}
        >
          <fieldset
            disabled={busy}
            className={
              pendingApproval || materialRequests.paused ? "hidden" : "flex min-w-0 flex-col gap-2"
            }
          >
            <div className="mint-composer">
              {!skillDraft && (
                // The native smoke test finds this label by its own text node, so the name is
                // collapsed with a zero font size instead of being wrapped in a hidden span.
                <label className="relative block text-[0px]">
                  {t("agent.instruction")}
                  <input
                    ref={input}
                    className="mint-composer-input"
                    placeholder={t("writing.skill.placeholder")}
                    value={instruction}
                    onChange={(event) => updateInstruction(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                      const suggestion = skill.suggestions?.length === 1 && skill.suggestions[0];
                      if (suggestion) {
                        event.preventDefault();
                        chooseSkill(suggestion);
                      }
                    }}
                  />
                </label>
              )}
              {!skillDraft && (skill.suggestions?.length || instruction.trim() === "/") && (
                <div className="border-y border-(--mint-line) px-2 py-2">
                  <WritingSkillChoices
                    platform={platform}
                    skills={savedSkills.skills}
                    suggestions={skill.suggestions ?? []}
                    onChoose={chooseSkill}
                    showImport={instruction.trim() === "/"}
                  />
                </div>
              )}
              <div className="mint-composer-bar">
                <label className="relative min-w-0">
                  <span className="sr-only">{t("writing.action")}</span>
                  <select
                    className="mint-composer-select"
                    value={action}
                    onChange={(event) => setActionOverride(event.target.value as WritingAction)}
                  >
                    {writingActions.map((id) => (
                      <option key={id} value={id} disabled={!canEdit && id !== "comment"}>
                        {t(`writing.${id}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="relative min-w-0">
                  <span className="sr-only">{t("writing.scope")}</span>
                  <select
                    className="mint-composer-select"
                    value={scope}
                    onChange={(event) => {
                      const next = event.target.value as Scope;
                      setScope(next);
                      const choice = writingConnectionChoice(
                        settings,
                        connectionSettingForScope(next),
                      );
                      if (
                        !recipientId &&
                        effectiveWritingRecipient(recipients, choice)?.id !== recipient?.id
                      ) {
                        setAllowedFolder(null);
                        setIncludeHistory(false);
                        toolPicker.clear();
                      }
                    }}
                  >
                    {(origin.folder ? (["folder"] as const) : scopes).map((id) => (
                      <option key={id} value={id} disabled={id === "selection" && !selectionText}>
                        {t(`writing.scope.${id}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="relative min-w-0 flex-1 basis-32">
                  <span className="sr-only">
                    {t(
                      sidebar && turns.length
                        ? "writing.compare.nextRecipient"
                        : "writing.recipient",
                    )}
                  </span>
                  <select
                    className="mint-composer-select w-full"
                    value={recipient?.id ?? ""}
                    title={recipient && labelFor(recipient)}
                    onChange={(event) => {
                      setRecipientId(event.target.value);
                      if (origin.folder) {
                        setActionOverride(null);
                        setFolderSelection(undefined);
                        setFolderAuthorization(undefined);
                      }
                      setAllowedFolder(null);
                      setIncludeHistory(false);
                      toolPicker.clear();
                    }}
                  >
                    {!recipient && (
                      <option value="">
                        {t(
                          loading
                            ? "writing.loading"
                            : connectionChoice || recipientId
                              ? "settings.modelUnavailable"
                              : "writing.chooseRecipient",
                        )}
                      </option>
                    )}
                    {recipients.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {labelFor(candidate)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            {!skillDraft && skill.id && (
              <WritingSkillPlan
                builtin={skill.builtin}
                custom={skill.custom}
                folder={skillFolder}
                action={action}
                preference={skillAction}
                controls={
                  skill.custom && (
                    <ExportWritingSkillButton platform={platform} skill={skill.custom} />
                  )
                }
              />
            )}
            {recipient && renderAgentAccess(recipient)}
            {loadFailed && (
              <p role="alert" className="mint-notice mint-notice-error">
                {t("writing.connectionsFailed")}
              </p>
            )}
            {folderCopy && recipient && (
              <fieldset className="mint-fieldset space-y-1">
                <legend>{t("writing.folder.include")}</legend>
                <p className="mint-hint">
                  {t(
                    folderBatch ? "writing.folder.copyBatchDetails" : "writing.folder.copyDetails",
                  )}
                </p>
                <div className="mint-scroll max-h-40 overflow-auto">
                  {folderPaths
                    ?.filter((path) => isFolderDocumentPath(relativePath(folderCopy, path)))
                    .map((path) => (
                      <label
                        key={path}
                        className="flex items-start gap-2 py-0.5 text-[12.5px] wrap-anywhere"
                      >
                        <input
                          type="checkbox"
                          className="mint-check mt-0.5"
                          checked={folderTargets?.has(path) ?? false}
                          onChange={(event) => {
                            const targets = new Set(folderTargets);
                            if (event.target.checked) targets.add(path);
                            else targets.delete(path);
                            setFolderSelection({ recipientId: recipient.id, paths: targets });
                          }}
                        />
                        {relativePath(folderCopy, path)}
                      </label>
                    ))}
                </div>
                {folderListingFailed && (
                  <p role="alert" className="mint-notice mint-notice-error">
                    {t("writing.folderRead")}
                  </p>
                )}
              </fieldset>
            )}
            {folderBatch && recipient && (
              <fieldset className="mint-fieldset space-y-1.5">
                <label className="mint-label grid gap-1">
                  {t("writing.folder.writeTargets")}
                  <textarea
                    className="mint-field"
                    rows={3}
                    value={writeTargetInput}
                    onChange={(event) =>
                      setFolderAuthorization({ recipient: recipient.id, text: event.target.value })
                    }
                  />
                </label>
                <p className="mint-hint">{t("writing.folder.writeDetails")}</p>
                {invalidWriteTargets && (
                  <p role="alert" className="mint-notice mint-notice-error">
                    {t("writing.folder.invalidTargets")}
                  </p>
                )}
                {renderWriteTargets(writeTargets)}
              </fieldset>
            )}
            {!title && (
              <label className="flex items-center gap-2 text-[12.5px]">
                <input
                  type="checkbox"
                  className="mint-switch"
                  checked={temporary}
                  onChange={(event) => onTemporaryChange(event.target.checked)}
                />
                {t("writing.temporary.label")}
              </label>
            )}
            <TaskContextChecklist
              platform={platform}
              named={named}
              recipient={recipient && labelFor(recipient)}
              vision={vision}
              selection={selectedText}
              draft={currentDraft}
              includeDraft={scope === "selection" ? setIncludeDraft : undefined}
              handlingFull={capacity.method === "full"}
              folder={origin.folder && origin.folder !== folder ? null : folder}
              searchEnabled={!!searchFolder}
              onSearchChange={(checked) =>
                setAllowedFolder(
                  checked && folder && recipient
                    ? { path: folder, recipientId: recipient.id }
                    : null,
                )
              }
            />
            {capacity.controls}
            <WritingPreferences
              preferences={preferences}
              openRequest={preferenceRequest}
              onOpened={onPreferenceOpened}
              correction={readWritingSkill(correction).instruction ?? correction}
            />
            <WritingToolPicker picker={toolPicker} />
            {showCallPlan && recipient && capacity.plan && (
              <WritingCallPlan
                recipient={labelFor(recipient)}
                requests={capacity.plan.contexts.map((taskContext) => ({
                  selectedText: capacity.plan?.selectedText,
                  taskContext,
                }))}
                limit={callLimit}
                toolEndpoint={toolPicker.plan?.endpoint}
                folderFileCount={folderCopy ? (folderTargets?.size ?? 0) : undefined}
              />
            )}
            {savedSkills.failed && (
              <p role="alert" className="mint-notice mint-notice-error">
                {t("writing.skill.loadFailed")}
              </p>
            )}
            {turns.length > 0 && !skill.custom && !skillDraft && (
              <label className="mint-hint flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mint-check mt-px"
                  checked={includeHistory}
                  onChange={(event) => setIncludeHistory(event.target.checked)}
                />
                {t("writing.includeHistory")}
              </label>
            )}
            {/* Pinned to the bottom of the panel: the materials above can be long. */}
            <div
              className={`sticky -bottom-3 z-10 -mx-3 flex flex-wrap items-center justify-between gap-2 border-t border-(--mint-line) px-3 pt-2 pb-3 ${
                sidebar ? "bg-(--mint-bg)" : "bg-(--mint-raised)"
              }`}
            >
              <button
                type="submit"
                aria-label={submitLabel}
                title={submitLabel}
                className="mint-btn mint-btn-primary min-w-0 shrink"
                disabled={
                  !recipient ||
                  !capacity.plan ||
                  (showCallPlan && callLimit.invalid) ||
                  toolPicker.incomplete ||
                  loading ||
                  !canSendInstruction ||
                  !preferences.available ||
                  named.loading ||
                  named.unconfirmed ||
                  (named.hasImages && !vision?.verified) ||
                  (folderBatch && (!writeTargets.length || invalidWriteTargets)) ||
                  (scope === "folder" && (folderCopy ? !folderPaths : !searchFolder))
                }
              >
                <Icon name="arrowUp" size={14} className="shrink-0" />
                {t(skillDraft ? "writing.skill.trialShort" : "writing.send")}
              </button>
              <button type="button" className={quietButton} onClick={onSettings}>
                {t("writing.manage")}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {skillDraft && trialResult && (
        <fieldset className="mint-fieldset space-y-2">
          <legend>{t("writing.skill.trialResult")}</legend>
          <p role="status" className="mint-badge">
            {t(`writing.task.${trialResult.status}`)}
          </p>
          <pre className={`mint-prose max-h-40 ${quotedText}`}>{trialResult.text}</pre>
          {trialResult.files?.map(({ path, text }) => (
            <details key={path} className="mint-disclosure wrap-anywhere">
              <summary>{path}</summary>
              <pre className="mint-pre mint-scroll max-h-40">{text}</pre>
            </details>
          ))}
          <WritingToolOutcome outcome={toolApproval.outcome} />
        </fieldset>
      )}
      {pause && <WritingCallPause pause={pause} usage={materialRequests.usage} />}
      {toolApproval.pending && (
        <WritingToolNotice pending={toolApproval.pending} onDecision={toolApproval.decide} />
      )}
      {busy && <WritingToolOutcome outcome={toolApproval.outcome} />}
      {materialRequests.pending && (
        <MaterialRequestNotice
          key={materialRequests.pending.id}
          pending={materialRequests.pending}
          platform={platform}
          vision={visionFor(recipients.find(({ id }) => id === attempt?.recipientId))}
          onDecision={(decision) => {
            materialRequests.decide(decision);
            if (active && attempt?.task.action === "direct") origin.editor.focus();
          }}
        />
      )}
      {closeConfirmation}
      {original && alternate && (
        <WritingComparison
          instruction={original.instruction}
          original={original.recipient}
          alternative={alternate.recipient}
          source={showSource}
          onSource={setShowSource}
          onClose={() => setComparisonId(null)}
          originalContent={renderTurnContent(original, originalIndex, true)}
          alternativeContent={renderTurnContent(alternate, alternateIndex, true)}
        />
      )}
    </Container>
  );
}

function WritingComparison({
  instruction,
  original,
  alternative,
  source,
  onSource,
  onClose,
  originalContent,
  alternativeContent,
}: {
  readonly instruction: string;
  readonly original: string;
  readonly alternative: string;
  readonly source: boolean;
  readonly onSource: (value: boolean) => void;
  readonly onClose: () => void;
  readonly originalContent: ReactNode;
  readonly alternativeContent: ReactNode;
}) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  return (
    <dialog
      {...props}
      onKeyDown={(event) => event.stopPropagation()}
      aria-label={t("writing.compare.title")}
      className="mint-dialog mint-scroll m-auto max-h-[90vh] animate-none w-[min(68rem,calc(100%-2rem))] overflow-auto p-4 text-[13px]"
    >
      <header className="mb-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="mint-dialog-title">{t("writing.compare.title")}</h2>
          <button type="button" className="mint-icon-btn" onClick={close}>
            <Icon name="close" />
            <span className="sr-only">{t("settings.close")}</span>
          </button>
        </div>
        <p className="w-fit max-w-full rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-2.5 py-1.5 whitespace-pre-wrap wrap-anywhere">
          {instruction}
        </p>
        <label className="mint-hint flex items-center gap-1.5">
          <input
            type="checkbox"
            className="mint-check"
            checked={source}
            onChange={(event) => onSource(event.target.checked)}
          />
          {t("writing.edit.source")}
        </label>
      </header>
      <div className="grid gap-3 md:grid-cols-2">
        <section
          aria-label={t("writing.compare.original")}
          className="mint-card mint-scroll space-y-2 md:max-h-[65vh] md:overflow-auto"
        >
          <h3 className="text-[13px] font-semibold">{t("writing.compare.original")}</h3>
          <p className="mint-hint">{original}</p>
          {originalContent}
        </section>
        <section
          aria-label={t("writing.compare.alternative")}
          className="mint-card mint-scroll space-y-2 md:max-h-[65vh] md:overflow-auto"
        >
          <h3 className="text-[13px] font-semibold">{t("writing.compare.alternative")}</h3>
          <p className="mint-hint">{alternative}</p>
          {alternativeContent}
        </section>
      </div>
    </dialog>
  );
}
