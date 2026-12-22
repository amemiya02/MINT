import type { TabStore } from "../tabs/tab-store.ts";
import { TaskRecorder } from "./session/task-recorder.ts";
import { announceChange, savedTasks } from "./useLoaded.ts";
import type { SavedTurn, SavedWritingTask, WritingTasksPlatform } from "./writing-tasks.ts";

interface ResultRecord {
  task: SavedWritingTask;
  readonly recorder: TaskRecorder;
  readonly stop: () => void;
}

const records = new WeakMap<WritingTasksPlatform, Map<string, ResultRecord>>();

/** The writing session that opens this task writes its record from now on. */
export function stopTrackingWritingResult(tasks: WritingTasksPlatform, id: string) {
  records.get(tasks)?.get(id)?.stop();
}

/**
 * File a result that has no panel of its own, such as a new draft, under its document. The first
 * call creates the record; later calls with the same id bring it up to date, so an attempt that
 * failed and its retry share one record. The record follows the document's first save.
 */
export function recordWritingResult(
  tasks: WritingTasksPlatform,
  store: TabStore,
  {
    tabId,
    id,
    turn,
    origin,
    onError,
  }: {
    readonly tabId: number;
    readonly id: string;
    readonly turn: SavedTurn;
    readonly origin?: SavedWritingTask["origin"];
    readonly onError: () => void;
  },
) {
  const tab = store.getState().tabs.find(({ id }) => id === tabId);
  const editor = store.editor(tabId);
  if (!tab || !editor) return;

  const open = records.get(tasks) ?? new Map<string, ResultRecord>();
  records.set(tasks, open);
  const known = open.get(id);
  const reading = editor.getSelection();
  const preferences = turn.preferences
    ?.filter(({ scope }) => scope === "task")
    .map(({ topic, guidance }) => ({ topic, guidance }));
  const task: SavedWritingTask = {
    version: 1,
    id,
    path: tab.path,
    title: known?.task.title ?? turn.instruction,
    updatedAt: Date.now(),
    baseline: editor.getText(),
    origin: origin ?? { from: reading.head, to: reading.head, located: true, text: "" },
    reading: { ...reading, top: editor.getVisibleRange().from },
    reviewScroll: 0,
    showSource: false,
    turns: [turn],
    taskPreferences: preferences?.length ? preferences : undefined,
  };
  if (known) {
    known.task = task;
    void known.recorder.save().catch(() => {});
    return;
  }

  // The document can be saved and closed before React mounts an effect for the saved path.
  const unsubscribe = store.subscribe(() => {
    const current = store.getState().tabs.find(({ documentId }) => documentId === tab.documentId);
    if (!current) record.stop();
    else if (current.path !== record.task.path) {
      record.task = { ...record.task, path: current.path };
      void record.recorder.save().catch(() => {});
    }
  });
  const record: ResultRecord = {
    task,
    recorder: new TaskRecorder(
      tasks,
      () => ({ ...record.task, updatedAt: Date.now() }),
      (saved) => {
        if (saved) announceChange(savedTasks);
        else onError();
      },
    ),
    stop() {
      unsubscribe();
      open.delete(id);
    },
  };
  open.set(id, record);
  void record.recorder.save().catch(() => {});
}
