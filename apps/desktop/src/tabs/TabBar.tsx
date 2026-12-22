import { useEffect } from "react";
import { useT } from "../i18n/index.ts";
import { Icon } from "../ui/Icon.tsx";
import { useTabStore, useTabsState } from "./context.ts";
import { tabName } from "./tab-name.ts";

import type { Pane } from "./tab-store.ts";

/** The row of tabs above the editor: one per open document in this window. */
export function TabBar({ pane }: { readonly pane: Pane }) {
  const t = useT();
  const store = useTabStore();
  const { tabs, activeId, selected } = useTabsState();
  const current = selected[pane];
  // However a tab became current (shortcut, Quick Open, a link), it is in view.
  useEffect(() => {
    if (current !== null)
      document.getElementById(`tab-${current}`)?.parentElement?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
  }, [current]);

  async function close(id: number) {
    if (!(await store.close(id))) return;
    const { activeId } = store.getState();
    if (activeId !== null) store.editor(activeId)?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={t("tabs.label")}
      className="flex min-h-9 overflow-x-auto bg-(--mint-surface) text-[13px] shadow-[inset_0_-1px_0_var(--mint-line)]"
    >
      {tabs
        .filter((tab) => tab.pane === pane)
        .map((tab) => {
          const name = tabName(t, tab);
          const active = tab.id === current;
          // Always in the page and clickable; quiet until the tab is current, hovered, or focused.
          const action = `mint-icon-btn size-5 transition-opacity duration-100 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 ${
            active ? "opacity-75 hover:opacity-100" : "opacity-0"
          }`;
          return (
            <div
              key={tab.id}
              className={`group relative flex shrink-0 items-center border-r border-(--mint-line) pr-1.5 transition-colors duration-100 ${
                active
                  ? `bg-(--mint-bg) font-medium text-(--mint-fg) after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] ${
                      // With two panes, only the one commands and typing go to is marked.
                      tab.id === activeId ? "after:bg-(--mint-accent)" : "after:bg-(--mint-border)"
                    }`
                  : "text-(--mint-muted) hover:bg-(--mint-hover) hover:text-(--mint-fg)"
              }`}
            >
              <button
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`tabpanel-${tab.id}`}
                title={tab.path ?? undefined}
                onClick={() => {
                  store.activate(tab.id);
                  store.editor(tab.id)?.focus();
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) void close(tab.id);
                }}
                className="max-w-56 truncate self-stretch pl-3 pr-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--mint-accent)"
              >
                {name}
              </button>
              <span className="flex w-3 items-center justify-center" aria-hidden={!tab.dirty}>
                {tab.dirty && (
                  <span
                    title={t("status.unsaved")}
                    className="size-1.5 rounded-full bg-(--mint-accent)"
                  />
                )}
              </span>

              <button
                type="button"
                aria-label={t("tabs.otherPane", { name })}
                title={t("tabs.otherPane", { name })}
                onClick={() => store.openInOtherPane(tab.id)}
                className={action}
              >
                <Icon name="panelRight" size={13} />
              </button>
              <button
                type="button"
                aria-label={t("tabs.close", { name })}
                onClick={() => void close(tab.id)}
                className={action}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          );
        })}
      {pane === "reference" && (
        <button
          type="button"
          aria-label={t("command.view.closeReferencePane")}
          title={t("command.view.closeReferencePane")}
          onClick={() => store.closeReferencePane()}
          className="mint-icon-btn mx-1 ml-auto size-6 self-center"
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}
