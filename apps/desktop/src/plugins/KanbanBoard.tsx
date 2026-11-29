import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { useTabStore } from "../tabs/context.ts";
import type { FolderViewProps } from "./folder-documents.ts";
import { type FolderDocument, propertiesOf, useFolderProperties } from "./folder-properties.ts";
import { canMoveCard, canReadFolder } from "./host.ts";
import { withStatus } from "./kanban-status.ts";
import { pluginName } from "./Plugins.tsx";

function statusOf(card: Pick<FolderDocument, "properties">) {
  return typeof card.properties.status === "string" ? card.properties.status : "";
}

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
  const statuses = [
    ...new Set([
      t("kanban.todo"),
      t("kanban.inProgress"),
      t("kanban.done"),
      ...(documents ?? []).map(statusOf),
    ]),
  ];
  async function move(card: FolderDocument, status: string) {
    if (!folder || !status || statusOf(card) === status || moving || !canMoveCard(manifest.id))
      return;
    setMoving(true);
    setError("");
    try {
      const before = await platform.readTextFile(card.path);
      if (
        !active.current ||
        !canMoveCard(manifest.id) ||
        store.getState().tabs.some((tab) => tab.path === card.path && tab.dirty)
      )
        throw new Error("Document unavailable for editing");
      if (statusOf({ properties: propertiesOf(before) }) !== statusOf(card))
        throw new Error("Status changed");
      const after = withStatus(before, status);
      if (propertiesOf(after).status !== status) throw new Error("Invalid status edit");
      await platform.applyDocumentEdit({ from: card.path, to: card.path, before, after });
    } catch {
      setError(t("kanban.failed", { name: relativePath(folder, card.path) }));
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
            {statuses.map((status) => (
              <section
                key={status}
                aria-label={status || t("kanban.unassigned")}
                className="mint-panel w-36 shrink-0 p-2"
                onDragOver={(e) => {
                  if (dragged.current && canWrite && status) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragged.current) void move(dragged.current, status);
                  dragged.current = null;
                }}
              >
                <div className="mb-2 flex min-h-5 items-center justify-between gap-2">
                  <h3 className="mint-group-title min-w-0 break-words">
                    {status || t("kanban.unassigned")}
                  </h3>
                  <span className="mint-badge">
                    {documents.filter((card) => statusOf(card) === status).length}
                  </span>
                </div>
                {documents
                  .filter((card) => statusOf(card) === status)
                  .map((card) => {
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
                          value={status}
                          onChange={(e) => void move(card, e.target.value)}
                        >
                          {statuses
                            .filter((s) => s || !status)
                            .map((s) => (
                              <option key={s} value={s} disabled={!s}>
                                {s || t("kanban.unassigned")}
                              </option>
                            ))}
                        </select>
                      </article>
                    );
                  })}
              </section>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
