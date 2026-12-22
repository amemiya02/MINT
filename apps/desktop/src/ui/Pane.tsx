import { createContext, type KeyboardEvent, type ReactNode, useContext } from "react";
import { useT } from "../i18n/index.ts";
import { Icon } from "./Icon.tsx";
import { IconButton } from "./IconButton.tsx";

/** Hides the sidebar, whichever pane is in it. */
export const HidePane = createContext<() => void>(() => {});

/** The frame of a sidebar pane: its title, the button that hides it, and what it shows. */
export function Pane({
  title,
  label = title,
  width = "w-60",
  element: Element = "aside",
  actions,
  onKeyDown,
  children,
}: {
  readonly title: string;
  /** What the pane is called, when its title names only the view it shows. */
  readonly label?: string;
  readonly width?: string;
  readonly element?: "aside" | "search";
  /** What is in the corner, when it is not the button that hides the sidebar. */
  readonly actions?: ReactNode;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  readonly children: ReactNode;
}) {
  const t = useT();
  const hide = useContext(HidePane);
  return (
    <Element
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`flex h-full shrink-0 flex-col border-r border-(--mint-line) bg-(--mint-sidebar-bg) text-[13px] ${width}`}
    >
      <header className="flex h-9 shrink-0 items-center gap-0.5 border-b border-(--mint-line) pr-1.5 pl-3">
        <h2 className="mint-pane-title flex-1 truncate">{title}</h2>
        {actions ?? (
          <IconButton label={t("sidebar.hide")} className="size-6" onClick={hide}>
            <Icon name="panelLeftClose" size={16} />
          </IconButton>
        )}
      </header>
      {children}
    </Element>
  );
}

/** The scrolling part of a pane. Long lists in it grow as the user scrolls (`useBatches`). */
export function PaneBody({ children }: { readonly children: ReactNode }) {
  return (
    <div className="mint-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
      {children}
    </div>
  );
}
