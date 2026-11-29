import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { useTabStore } from "../tabs/context.ts";
import type { FolderViewProps } from "./folder-documents.ts";
import { type FolderDocument, propertiesOf, useFolderProperties } from "./folder-properties.ts";
import { canMoveCard, canReadFolder } from "./host.ts";
import { columnOf, type KanbanColumn, kanbanColumns, withStatus } from "./kanban-status.ts";
import { pluginName } from "./Plugins.tsx";

function statusOf(card: Pick<FolderDocument, "properties">) {
  return typeof card.properties.status === "string" ? card.properties.status : "";
}

/** The card's document is open with edits the writer has not saved yet. */
class UnsavedEdits extends Error {}

export function KanbanBoard(props: FolderViewProps) {
  const { manifest, folder, platform, granted, onOpen } = props;
  const t = useT();
  const store = useTabStore();
  const [revision, setRevision] = useState(0);
  const { documents, failed } = useFolderProperties(props, revision);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const dragged = useRef<FolderDocument | null>(null);
  const canWrite = canMoveCard(manifest.id);
  const columns = kanbanColumns((documents ?? []).map(statusOf), t);
  async function move(card: FolderDocument, column: KanbanColumn | undefined) {
    const status = column?.status;
    if (
      !folder ||
      !status ||
      columnOf(columns, statusOf(card)) === column ||
      moving ||
      !canMoveCard(manifest.id)
    )
      return;
    setMoving(true);
    setError("");
    try {
      const before = await platform.readTextFile(card.path);
      if (!active.current || !canMoveCard(manifest.id))
        throw new Error("Document unavailable for editing");
      if (store.getState().tabs.some((tab) => tab.path === card.path && tab.dirty))
        throw new UnsavedEdits();
      if (statusOf({ properties: propertiesOf(before) }) !== statusOf(card))
        throw new Error("Status changed");
      const after = withStatus(before, status);
      if (propertiesOf(after).status !== status) throw new Error("Invalid status edit");
      await platform.applyDocumentEdit({ from: card.path, to: card.path, before, after });
    } catch (e) {
      const name = relativePath(folder, card.path);
      setError(t(e instanceof UnsavedEdits ? "kanban.unsaved" : "kanban.failed", { name }));
    } finally {
      setRevision((r) => r + 1);
      setMoving(false);
    }
  }
  return (
    <aside
      aria-label={pluginName(manifest, t)}
      className="mint-scroll flex h-full w-[32rem] max-w-[60%] shrink-0 flex-col gap-2 overflow-auto border-r border-(--mint-line) bg-(--mint-sidebar-bg) p-2 text-[13px]"
    >
      <h2 className="mint-pane-title px-2 py-1">{pluginName(manifest, t)}</h2>
      {granted && error && (
        <p role="alert" className="mint-notice mint-notice-error">
          {error}
        </p>
      )}
      {!granted ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderDenied")}
        </p>
      ) : !folder ? (
        <p className="mint-hint px-2">{t("plugin.propertyFolder")}</p>
      ) : failed ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderError")}
        </p>
      ) : !documents ? (
        <p className="mint-working px-2">{t("plugin.loadingProperties")}</p>
      ) : !documents.length ? (
        <p className="mint-hint px-2">{t("plugin.noDocuments")}</p>
      ) : (
        <>
          {!canWrite && <p className="mint-notice">{t("kanban.readOnly")}</p>}
          <div className="flex min-h-36 gap-2">
            {columns.map((column) => {
              const cards = documents.filter(
                (card) => columnOf(columns, statusOf(card)) === column,
              );
              return (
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
                    <span className="mint-badge">{cards.length}</span>
                  </div>
                  {cards.map((card) => {
                    const name = relativePath(folder, card.path);
                    return (
                      <article
                        key={card.path}
                        draggable={canWrite && !moving}
                        onDragStart={(e) => {
                          dragged.current = card;
                          e.dataTransfer.setData("text/plain", name);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          dragged.current = null;
                        }}
                        className={`mint-card mb-1.5 p-2 last:mb-0 ${canWrite && !moving ? "cursor-grab" : ""}`}
                      >
                        <button
                          type="button"
                          className="block w-full break-all rounded-[3px] text-left text-[13px] leading-5 font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--mint-accent)"
                          onClick={() => {
                            if (canReadFolder(manifest.id)) onOpen(card.path);
                          }}
                        >
                          {name}
                        </button>
                        <select
                          className="mint-field mt-2 min-h-6 w-full py-0 text-[12px]"
                          aria-label={t("kanban.move", { name })}
                          disabled={!canWrite || moving}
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
              );
            })}
          </div>
        </>
      )}
    </aside>
  );
}
