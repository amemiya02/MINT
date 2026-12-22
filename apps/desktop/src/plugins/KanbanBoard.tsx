import { useMemo, useRef, useState } from "react";
import type { IndexedDocument } from "../folder/folder-index.ts";
import { useFolderValues } from "../folder/useFolderValues.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import type { DocumentEdit } from "../platform/platform.ts";
import { useTabStore } from "../tabs/context.ts";
import { Notice } from "../ui/Notice.tsx";
import { useBatches } from "../ui/useBatches.tsx";
import { FolderPluginPane, type FolderViewProps, permittedFolder } from "./FolderPluginPane.tsx";
import { propertiesOf } from "./folder-properties.ts";
import { canMoveCard } from "./host.ts";
import { columnOf, type KanbanColumn, kanbanColumns, withStatus } from "./kanban-status.ts";

interface Card {
  readonly document: IndexedDocument;
  /** Empty for a document without a status. */
  readonly status: string;
}

function cardOf(document: IndexedDocument): Card {
  const { status } = propertiesOf(document.text);
  return { document, status: typeof status === "string" ? status : "" };
}

export function KanbanBoard(props: FolderViewProps) {
  const { manifest, tree } = props;
  const t = useT();
  const store = useTabStore();
  const { index, root, open } = permittedFolder(props);
  const { state, values: cards } = useFolderValues(index, cardOf);
  const [moving, setMoving] = useState(false);
  /** What came of the last move, with the edit that takes it back if it went through. */
  const [outcome, setOutcome] = useState<{ text: string; undo?: DocumentEdit } | null>(null);
  const dragged = useRef<Card | null>(null);
  const mayMove = canMoveCard(manifest.id);
  const canWrite = mayMove && !moving;
  const { columns, board } = useMemo(() => {
    const columns = kanbanColumns(
      cards.map((card) => card.status),
      t,
    );
    const board = columns.map((column) => ({
      column,
      shown: cards.filter((card) => columnOf(columns, card.status) === column),
    }));
    return { columns, board };
  }, [cards, t]);
  const { limit, more } = useBatches(Math.max(...board.map(({ shown }) => shown.length)));

  const refusal = (kind: "failed" | "unsaved", path: string) => ({
    text: t(`kanban.${kind}`, { name: relativePath(root, path) }),
  });

  /** Write an edit unless the document changed since the board read it. */
  async function write(edit: DocumentEdit, done: typeof outcome) {
    if (!tree || moving || !canMoveCard(manifest.id)) return;
    if (store.getState().tabs.some((tab) => tab.path === edit.from && tab.dirty)) {
      setOutcome(refusal("unsaved", edit.from));
      return;
    }
    setMoving(true);
    try {
      const written = await store.writeFolderEdit(root, edit, (editor) => {
        // Typing since the check above must not be lost: the store then reports a conflict.
        if (editor.getText() !== edit.before) return false;
        editor.replaceText(edit.after);
        return true;
      });
      setOutcome(written ? done : refusal("unsaved", edit.from));
    } catch {
      setOutcome(refusal("failed", edit.from));
    } finally {
      // Show what the file holds now, whether or not the move went through.
      tree.index.changed([edit.from]);
      setMoving(false);
    }
  }

  async function move({ document, status }: Card, to: KanbanColumn | undefined) {
    if (!to?.status || columnOf(columns, status) === to) return;
    const { path, text: before } = document;
    let after = before;
    try {
      after = withStatus(before, to.status);
    } catch {
      // The board does not touch front matter it cannot edit safely.
    }
    if (propertiesOf(after).status !== to.status) {
      setOutcome(refusal("failed", path));
      return;
    }
    await write(
      { from: path, to: path, before, after },
      {
        text: t("kanban.moved", { name: relativePath(root, path), column: to.label }),
        undo: { from: path, to: path, before: after, after: before },
      },
    );
  }

  const undo = outcome?.undo;
  return (
    <FolderPluginPane
      {...props}
      width="w-[32rem] max-w-[60%]"
      state={state}
      empty={cards.length === 0}
      needFolderText="plugin.propertyFolder"
      loadingText="plugin.loadingProperties"
      emptyText="plugin.noDocuments"
      banner={
        outcome && (
          <Notice
            tone={undo ? "info" : "error"}
            actions={undo && [{ label: t("move.undo"), run: () => void write(undo, null) }]}
          >
            {outcome.text}
          </Notice>
        )
      }
    >
      {!mayMove && <p className="mint-notice">{t("kanban.readOnly")}</p>}
      <div className="flex min-h-36 gap-2">
        {board.map(({ column, shown }) => (
          <section
            key={column.status}
            aria-label={column.label}
            className="mint-panel w-36 shrink-0 p-2"
            onDragOver={(e) => {
              if (dragged.current && canWrite && column.status) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged.current) void move(dragged.current, column);
              dragged.current = null;
            }}
          >
            <div className="mb-2 flex min-h-5 items-center justify-between gap-2">
              <h3 className="mint-group-title min-w-0 break-words">{column.label}</h3>
              <span className="mint-badge">{shown.length}</span>
            </div>
            {shown.slice(0, limit).map((card) => {
              const { path } = card.document;
              const name = relativePath(root, path);
              return (
                <article
                  key={path}
                  draggable={canWrite}
                  onDragStart={(e) => {
                    dragged.current = card;
                    e.dataTransfer.setData("text/plain", name);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    dragged.current = null;
                  }}
                  className={`mint-card mb-1.5 p-2 last:mb-0 ${canWrite ? "cursor-grab" : ""}`}
                >
                  <button
                    type="button"
                    className="block w-full break-all rounded-[3px] text-left text-[13px] leading-5 font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--mint-accent)"
                    onClick={() => open(path)}
                  >
                    {name}
                  </button>
                  <select
                    className="mint-field mt-2 min-h-6 w-full py-0 text-[12px]"
                    aria-label={t("kanban.move", { name })}
                    disabled={!canWrite}
                    value={column.status}
                    onChange={(e) =>
                      void move(
                        card,
                        columns.find((c) => c.status === e.target.value),
                      )
                    }
                  >
                    {columns
                      .filter((c) => c.status || !column.status)
                      .map((c) => (
                        <option key={c.status} value={c.status} disabled={!c.status}>
                          {c.label}
                        </option>
                      ))}
                  </select>
                </article>
              );
            })}
          </section>
        ))}
      </div>
      {more}
    </FolderPluginPane>
  );
}
