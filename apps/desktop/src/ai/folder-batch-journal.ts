import { baseName, parentPath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import type { FolderChange, FolderMutation } from "./folder-changes.ts";
import type { SavedTurn } from "./writing-tasks.ts";

export interface FolderBatchJournal {
  readonly turn: SavedTurn;
  readonly turnIndex: number;
  readonly operation: "write" | "revert";
  readonly mutation: FolderMutation;
}

/** Read the interrupted step's disk result once. Resume review without replaying any writes. */
export async function reconcileFolderBatch(
  platform: Platform,
  { turn, turnIndex, operation, mutation }: FolderBatchJournal,
  turns: readonly SavedTurn[],
): Promise<readonly SavedTurn[]> {
  const { from, to, before, after, index } = mutation;
  const inspect = async (path: string): Promise<string | undefined | null> => {
    try {
      return await platform.readTextFile(path);
    } catch {
      // A missing file differs from a file we cannot read. Directory entries
      // let the Platform establish absence without interpreting OS error text.
      try {
        const items = await platform.readDirectory(parentPath(path));
        return items.some(({ name }) => name === baseName(path)) ? null : undefined;
      } catch {
        return null;
      }
    }
  };
  const source = await inspect(from);
  const destination = from === to ? source : await inspect(to);
  const applied = destination === after && (from === to || source === undefined);
  const unchanged = source === before && (from === to || destination === undefined);
  const writing = operation === "write";
  const settled = { status: writing ? "applied" : "reverted", current: undefined } as const;
  const conflict = { current: source ?? undefined };
  const problem = writing ? "result" : "undoResult";
  const changes = turn.folderChanges?.map((change, position): FolderChange => {
    if (position !== index || (unchanged && !applied)) return change;
    return applied
      ? { ...change, ...settled, [problem]: undefined }
      : { ...change, ...conflict, [problem]: "conflict" };
  });
  const result = [...turns];
  result[turnIndex] = { ...turn, folderChanges: changes };
  return result;
}
