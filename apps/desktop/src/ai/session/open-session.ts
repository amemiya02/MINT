import { trackPassage } from "../writing-selection.ts";
import type { SavedWritingTask } from "../writing-tasks.ts";
import { mapReviewRanges } from "./review-ranges.ts";
import { type WritingOrigin, WritingSession } from "./writing-session.ts";

type Options = Omit<ConstructorParameters<typeof WritingSession>[0], "origin">;

export function startSession(options: Options, origin: Omit<WritingOrigin, "id">) {
  return new WritingSession({ ...options, origin: { ...origin, id: crypto.randomUUID() } });
}

/** Open a saved task in this tab, with its positions moved to where the text is now. */
export function restoreSession(
  options: Options,
  editor: WritingOrigin["editor"],
  task: SavedWritingTask,
  restoreReading: boolean,
) {
  const mapper = mapReviewRanges(task.baseline, editor.getText());
  const place = mapper.range(task.origin);
  const tracked = trackPassage(editor, place, task.origin.text);
  const session = new WritingSession(
    {
      ...options,
      origin: {
        id: task.id,
        folder: task.folder,
        editor,
        text: task.origin.text,
        range: {
          ...tracked,
          hasBoundaries: () => place.located && tracked.hasBoundaries(),
        },
      },
    },
    task,
  );
  void session.restore(task, mapper);
  if (restoreReading)
    editor.restoreReadingPosition({
      anchor: mapper.point(task.reading.anchor),
      head: mapper.point(task.reading.head),
      top: mapper.point(task.reading.top),
    });
  return session;
}
