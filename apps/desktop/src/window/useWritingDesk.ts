import { useCallback, useEffect, useState } from "react";
import type { WritingAssistantRequest } from "../ai/WritingAssistant.tsx";
import type { WritingTask } from "../ai/WritingTasks.tsx";
import { captureWritingSelection, type WritingSelection } from "../ai/writing-selection.ts";
import {
  openWritingReviews,
  type SavedWritingTask,
  type WritingTaskOpenRequest,
  type WritingTaskOpenResult,
} from "../ai/writing-tasks.ts";
import type { Platform } from "../platform/platform.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import type { WorkFolder } from "./useWorkFolder.ts";

/** The AI writing work of a window: running tasks, open composers, drafts and the agent dialog. */
export function useWritingDesk(platform: Platform, store: TabStore, folder: WorkFolder) {
  const [tasks, setTasks] = useState<ReadonlyMap<string, WritingTask>>(() => new Map());
  const publishTask = useCallback((id: string, task: WritingTask | null) => {
    setTasks((previous) => {
      if (!task && !previous.has(id)) return previous;
      const next = new Map(previous);
      if (task) next.set(id, task);
      else next.delete(id);
      return next;
    });
  }, []);

  /** What the composer of a tab was last asked to open with. */
  const [request, setRequest] = useState<(WritingAssistantRequest & { tabId: number }) | null>(
    null,
  );
  const [dialog, setDialog] = useState<"current" | "all" | "review" | null>(null);
  const [restore, setRestore] = useState<(WritingTaskOpenRequest & { tabId: number }) | null>(null);

  async function openTask(
    task: SavedWritingTask | WritingTask,
    returnToTab?: number,
  ): Promise<WritingTaskOpenResult> {
    const from = store.getState().activeId;
    if (task.folder) {
      // The task keeps the folder as it was named then; an open folder is named as the disk does.
      const recorded = task.folder;
      const root = await platform.resolveDocumentPath(recorded).catch(() => recorded);
      if (root !== folder.root && !(await folder.open(root))) return false;
    }
    if ("reveal" in task) {
      task.reveal();
      return true;
    }
    const reviews = openWritingReviews(platform.writingTasks);
    const live = reviews.get(task.id);
    if (live) {
      live.focus(returnToTab);
      return true;
    }
    let tabId: number;
    if (task.path !== null) {
      const openTabs = store.getState().tabs.filter(({ path }) => path === task.path);
      const openReviews = [...reviews.values()];
      // Opening an existing document selects its first view.
      if (openReviews.some((review) => review.tabId === openTabs[0]?.id && review.temporary))
        return "temporary";
      const busy = openReviews.some(
        (review) => review.busy && openTabs.some(({ id }) => id === review.tabId),
      );
      if (busy) return false;
      await store.openDocument(task.path);
      const { tabs, activeId } = store.getState();
      const target = tabs.find(({ id, path }) => id === activeId && path === task.path);
      if (!target) return false;
      tabId = target.id;
    } else {
      tabId = store.restoreDocument(null, task.baseline);
    }
    return new Promise<WritingTaskOpenResult>((resolve) => {
      function complete(result: WritingTaskOpenResult) {
        unsubscribe();
        setRestore(null);
        if (result !== true && from !== null) store.activate(from);
        resolve(result);
      }
      const unsubscribe = store.subscribe(() => {
        if (!store.getState().tabs.some(({ id }) => id === tabId)) complete(false);
      });
      setRestore({ tabId, task, returnToTab, complete });
    });
  }

  const [drafts, setDrafts] = useState<ReadonlySet<number>>(() => new Set());
  const closeDraft = useCallback(
    (tabId: number) => {
      setDrafts((previous) => new Set([...previous].filter((id) => id !== tabId)));
      if (store.getState().activeId === tabId) store.editor(tabId)?.focus();
    },
    [store],
  );

  const [agent, setAgent] = useState<{
    readonly tabId: number;
    readonly origin: WritingSelection;
    readonly visible: boolean;
  } | null>(null);
  const agentOrigin = agent?.origin;
  useEffect(() => () => agentOrigin?.range.release(), [agentOrigin]);
  const agentTabId = agent?.tabId;
  useEffect(() => {
    if (agentTabId === undefined) return;
    return store.subscribe(() => {
      if (!store.getState().tabs.some(({ id }) => id === agentTabId)) setAgent(null);
    });
  }, [store, agentTabId]);

  return {
    tasks,
    publishTask,
    request,
    ask: setRequest,
    dialog,
    setDialog,
    restore,
    openTask,
    drafts,
    startDraft: (tabId: number) => setDrafts((previous) => new Set([...previous, tabId])),
    closeDraft,
    agent,
    /** Show the agent dialog for the selection of a tab. Returns whether there is one to ask about. */
    askAgent(tabId: number | null): boolean {
      if (agent) {
        store.activate(agent.tabId);
        setAgent({ ...agent, visible: true });
        return true;
      }
      const editor = tabId === null ? null : store.editor(tabId);
      const origin = editor && captureWritingSelection(editor);
      if (tabId === null || !origin) return false;
      setAgent({ tabId, origin, visible: true });
      return true;
    },
    showAgent: (visible: boolean) => setAgent((current) => current && { ...current, visible }),
    closeAgent: () => setAgent(null),
  };
}

export type WritingDesk = ReturnType<typeof useWritingDesk>;
