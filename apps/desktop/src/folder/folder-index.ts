import { reasonOf } from "../errors.ts";
import { documentExtensions, isWithin } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";

/** A document as last read. A changed document is a new object. */
export interface IndexedDocument {
  readonly path: string;
  readonly text: string;
}

/** A listed document whose text cannot be read, e.g. because it is not UTF-8. */
export interface UnreadableDocument {
  readonly path: string;
  readonly reason: string;
}

export interface FolderContents {
  /** Every document in the folder, in display order. */
  readonly paths: readonly string[];
  readonly documents: readonly IndexedDocument[];
  readonly unreadable: readonly UnreadableDocument[];
}

/**
 * What a view derives from one document. Its result is kept with the document, so pass the same
 * function every time rather than a new closure.
 */
export type Projection<T> = (document: IndexedDocument) => T;

export interface FolderValues<T> {
  readonly paths: readonly string[];
  /** One value per readable document. */
  readonly values: readonly T[];
}

type Entry = IndexedDocument | UnreadableDocument;

/** How many documents are read at a time. */
const readConcurrency = 16;

/** How long deriving may keep the thread, in ms, before pending input gets its turn. */
const slice = 5;

/** How long the documents stay in memory once nothing uses them, e.g. between two panes. */
const keepFor = 30_000;

/**
 * The documents of the open folder, for everything that looks at all of them: backlinks, the
 * graph, tags, properties, tasks, link updates and wikilinks. The folder is listed and read once,
 * on first use; after that only documents that changed on disk are read again.
 */
export class FolderIndex {
  private listing: Promise<readonly string[]> | null = null;
  /** The last listing: the same array for as long as the folder holds the same documents. */
  private paths: readonly string[] = [];
  private readonly entries = new Map<string, Entry>();
  private readonly reading = new Map<string, Promise<Entry>>();
  /** Changed documents that may no longer exist. */
  private readonly doubtful = new Set<string>();
  private derived = new WeakMap<IndexedDocument, Map<Projection<unknown>, unknown>>();
  private readonly followers = new Set<() => void>();
  /** Calls in progress and followers. */
  private uses = 0;
  private keep = keepFor;
  private dropping?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly platform: Platform,
    readonly root: string,
  ) {}

  /** These files or directories changed on disk. */
  changed(paths: readonly string[]) {
    for (const path of paths) {
      const read = this.entries.delete(path);
      const beingRead = this.reading.delete(path);
      if (read || beingRead || this.doubtful.has(path)) {
        this.doubtful.add(path);
        continue;
      }
      // Something new, a directory, or a file that is no document but may be an ignore file.
      this.listing = null;
      for (const known of [...this.entries.keys(), ...this.reading.keys()]) {
        if (!isWithin(known, path)) continue;
        this.entries.delete(known);
        this.reading.delete(known);
      }
    }
    for (const update of this.followers) update();
  }

  /** Changes on disk go unnoticed from now on, so nothing may be kept beyond its use. */
  unwatched() {
    this.keep = 0;
    this.use()();
  }

  /** Every document in the folder, readable or not. */
  async list(): Promise<readonly string[]> {
    const done = this.use();
    try {
      if (this.doubtful.size > 0) this.listing = null;
      this.doubtful.clear();
      this.listing ??= this.platform
        .listFolderFiles(this.root, documentExtensions)
        .then((paths) => {
          if (!sameItems(paths, this.paths)) this.paths = paths;
          return this.paths;
        });
      return await this.listing;
    } catch (error) {
      this.listing = null;
      throw error;
    } finally {
      done();
    }
  }

  /** Every document with its text, reading only what is not known. Gives up once not `wanted`. */
  async read(wanted: () => boolean = () => true): Promise<FolderContents> {
    const done = this.use();
    try {
      for (;;) {
        // Reading a changed document also tells whether it still exists, which saves a listing.
        await forEach([...this.doubtful], wanted, async (path) => {
          await this.load(path);
          const entry = this.entries.get(path);
          if (entry && "text" in entry) this.doubtful.delete(path);
        });
        const paths = await this.list();
        const missing = paths.filter((path) => !this.entries.has(path));
        if (missing.length === 0 || !wanted()) return this.contents(paths);
        await forEach(missing, wanted, (path) => this.load(path));
      }
    } finally {
      done();
    }
  }

  /** One document, which may be missing from the listing, e.g. in an ignored folder. */
  async readOne(path: string): Promise<IndexedDocument | UnreadableDocument> {
    return this.entries.get(path) ?? this.fetch(path);
  }

  /** `project` of each document, in short slices so that typing goes on. */
  async derive<T>(
    documents: readonly IndexedDocument[],
    project: Projection<T>,
    wanted: () => boolean = () => true,
  ): Promise<T[]> {
    const values: T[] = [];
    let start = performance.now();
    for (const document of documents) {
      if (!wanted()) break;
      const known = this.derived.get(document) ?? new Map<Projection<unknown>, unknown>();
      this.derived.set(document, known);
      if (!known.has(project)) known.set(project, project(document));
      values.push(known.get(project) as T);
      if (performance.now() - start < slice) continue;
      await nextTask();
      start = performance.now();
    }
    return values;
  }

  /**
   * Hand `project` of every document to `deliver`, now and after every change, until the returned
   * function is called.
   */
  follow<T>(
    project: Projection<T>,
    deliver: (result: FolderValues<T> | "error") => void,
  ): () => void {
    let active = true;
    let running = false;
    let again = false;
    let last: FolderContents | null = null;
    const isActive = () => active;

    const refresh = async () => {
      const contents = await this.read(isActive);
      if (!active || (last && sameContents(last, contents))) return;
      const values = await this.derive(contents.documents, project, isActive);
      if (!active) return;
      last = contents;
      deliver({ paths: contents.paths, values });
    };
    const update = async () => {
      again = true;
      if (running) return;
      running = true;
      while (again && active) {
        again = false;
        try {
          await refresh();
        } catch {
          last = null;
          if (active) deliver("error");
        }
      }
      running = false;
    };

    const done = this.use();
    this.followers.add(update);
    void update();
    return () => {
      active = false;
      this.followers.delete(update);
      done();
    };
  }

  private contents(paths: readonly string[]): FolderContents {
    if (this.entries.size > paths.length) {
      const listed = new Set(paths);
      for (const path of this.entries.keys()) if (!listed.has(path)) this.entries.delete(path);
    }
    const documents: IndexedDocument[] = [];
    const unreadable: UnreadableDocument[] = [];
    for (const path of paths) {
      const entry = this.entries.get(path);
      if (entry && "text" in entry) documents.push(entry);
      else if (entry) unreadable.push(entry);
    }
    return { paths, documents, unreadable };
  }

  /** Read a document unless it is known or being read. */
  private load(path: string): Promise<Entry> {
    const known = this.entries.get(path);
    if (known) return Promise.resolve(known);
    let reading = this.reading.get(path);
    if (!reading) {
      reading = this.fetch(path).then((entry) => {
        // The document may have changed since the read began; then the next read counts.
        if (this.reading.get(path) === reading) {
          this.reading.delete(path);
          this.entries.set(path, entry);
        }
        return entry;
      });
      this.reading.set(path, reading);
    }
    return reading;
  }

  private fetch(path: string): Promise<Entry> {
    return this.platform.readTextFile(path).then(
      (text) => ({ path, text }),
      (error: unknown) => ({ path, reason: reasonOf(error) }),
    );
  }

  /** Hold on to the documents until the returned function is called, and a while longer. */
  private use(): () => void {
    clearTimeout(this.dropping);
    this.uses++;
    return () => {
      if (--this.uses > 0) return;
      this.dropping = setTimeout(() => {
        this.listing = null;
        this.paths = [];
        this.entries.clear();
        this.reading.clear();
        this.doubtful.clear();
        this.derived = new WeakMap();
      }, this.keep);
    };
  }
}

/** Run `fn` for every item, a few at a time, for as long as the result is `wanted`. */
async function forEach<T>(
  items: readonly T[],
  wanted: () => boolean,
  fn: (item: T) => Promise<unknown>,
) {
  const rest = items.values();
  const worker = async () => {
    for (const item of rest) {
      if (!wanted()) return;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: readConcurrency }, worker));
}

/** Unlike a timeout, a message is not held back when many follow each other. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function sameContents(a: FolderContents, b: FolderContents): boolean {
  return a.paths === b.paths && sameItems(a.documents, b.documents);
}
