import { useRef, useState } from "react";
import { commands } from "../commands.ts";
import { useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { useTabStore } from "../tabs/context.ts";
import { tabName } from "../tabs/tab-name.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";

const formats = commands.filter((command) => command.menu === "format");
const icons: Record<string, IconName> = {
  "format.bold": "bold",
  "format.italic": "italic",
  "format.link": "link",
};

export type ToolbarPosition = "top" | "side" | "hidden";

export function FormattingToolbar({
  tab,
  position,
}: {
  readonly tab: Tab;
  readonly position: Exclude<ToolbarPosition, "hidden">;
}) {
  const store = useTabStore();
  const t = useT();
  const [tabStop, setTabStop] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const vertical = position === "side";

  return (
    <div
      role="toolbar"
      aria-label={t(tab.pane === "primary" ? "toolbar.left" : "toolbar.right", {
        name: tabName(t, tab),
      })}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      className={`flex shrink-0 items-center gap-0.5 border-(--mint-line) px-2 py-1 ${vertical ? "flex-col border-r" : "border-b"}`}
    >
      {formats.map((command, index) => {
        const label = t(command.title);
        const icon = icons[command.id];
        return (
          <button
            key={command.id}
            type="button"
            ref={(button) => {
              buttons.current[index] = button;
            }}
            tabIndex={tabStop === index ? 0 : -1}
            onFocus={() => setTabStop(index)}
            onKeyDown={(event) => {
              const next = vertical ? "ArrowDown" : "ArrowRight";
              const previous = vertical ? "ArrowUp" : "ArrowLeft";
              if (event.key !== next && event.key !== previous) return;
              event.preventDefault();
              const offset = event.key === next ? 1 : -1;
              buttons.current[(index + offset + formats.length) % formats.length]?.focus();
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const editor = store.editor(tab.id);
              editor?.execute(command.editor[0]);
              editor?.focus();
            }}
            aria-keyshortcuts={
              command.accelerator ? ariaKeyShortcut(command.accelerator) : undefined
            }
            title={
              command.accelerator ? `${label} (${formatAccelerator(command.accelerator)})` : label
            }
            className={`mint-btn mint-btn-sm border-transparent ${icon ? "mint-btn-icon" : ""}`}
          >
            {icon ? (
              <>
                <Icon name={icon} size={15} />
                <span className="sr-only">{label}</span>
              </>
            ) : (
              label
            )}
          </button>
        );
      })}
    </div>
  );
}
