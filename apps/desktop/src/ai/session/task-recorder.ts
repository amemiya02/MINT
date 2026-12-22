import {
  type SavedWritingTask,
  type WritingTasksPlatform,
  writeTaskCheckpoint,
} from "../writing-tasks.ts";

/** How long reading positions and typing may stay unsaved. Decisions are saved at once. */
const touchDelay = 2_000;

/**
 * Writes one writing task to private app data. Each write carries the whole task as it is when the
 * write starts, so requests that arrive while another write waits need no write of their own.
 */
export class TaskRecorder {
  private version: number | undefined;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waiting: Promise<void> | null = null;

  constructor(
    private readonly tasks: WritingTasksPlatform,
    private readonly snapshot: () => SavedWritingTask,
    private readonly onResult: (saved: boolean) => void,
    savedVersion?: number,
  ) {
    this.version = savedVersion;
  }

  get created() {
    return this.version !== undefined;
  }

  /** Create the record, or bring an existing one up to date. Rejects when it could not be written. */
  save(): Promise<void> {
    this.cancelTimer();
    if (this.waiting) return this.waiting;
    const write = writeTaskCheckpoint(this.tasks, async () => {
      this.waiting = null;
      const previous = this.version;
      const record = this.snapshot();
      if (previous === undefined) {
        await this.tasks.create(record);
        this.version = record.updatedAt;
        return;
      }
      const updatedAt = Math.max(previous + 1, record.updatedAt);
      await this.tasks.update({ ...record, updatedAt }, previous);
      this.version = updatedAt;
    });
    this.waiting = write;
    write.then(
      () => this.onResult(true),
      () => this.onResult(false),
    );
    return write;
  }

  /** Something small changed, such as the reading position. Save it soon, together with the rest. */
  touch() {
    if (!this.created || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save().catch(() => {});
    }, touchDelay);
  }

  /** Write what `touch` left waiting. */
  flush() {
    if (this.timer !== null) void this.save().catch(() => {});
  }

  private cancelTimer() {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }
}
