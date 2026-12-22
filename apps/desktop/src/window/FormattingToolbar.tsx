import { Fragment, useRef, useState } from "react";
import { activeShortcut, type EditorCommandId, findCommand, runInEditor } from "../commands.ts";
import { useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { useSettings } from "../settings/useSettings.ts";
import { useTabStore } from "../tabs/context.ts";
import { tabName } from "../tabs/tab-name.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";

/** The buttons in groups: formats of the text, then of the paragraph. */
const groups: readonly (readonly (readonly [EditorCommandId, IconName])[])[] = [
  [
    ["format.bold", "bold"],
    ["format.italic", "italic"],
    ["format.strikethrough", "strikethrough"],
    ["format.code", "code"],
    ["format.link", "link"],
  ],
  [
    ["paragraph.bulletList", "bulletList"],
    ["paragraph.orderedList", "orderedList"],
    ["paragraph.taskList", "tasks"],
    ["paragraph.quote", "quote"],
    ["paragraph.codeBlock", "codeBlock"],
    ["paragraph.table", "table"],
  ],
];
const buttonIds = groups.flat().map(([id]) => id);

/** Formatting buttons for one pane: they act on that pane's selection, not the active one's. */
export function FormattingToolbar({ tab }: { readonly tab: Tab }) {
  const store = useTabStore();
  const t = useT();
  const { shortcuts } = useSettings().settings;
  const [tabStop, setTabStop] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function button(id: EditorCommandId, icon: IconName) {
    const command = findCommand(id);
    const index = buttonIds.indexOf(id);
    const label = t(command.title);
    const shortcut = activeShortcut(command, shortcuts);
    return (
      <button
        key={id}
        type="button"
        ref={(element) => {
          buttons.current[index] = element;
        }}
        tabIndex={tabStop === index ? 0 : -1}
        onFocus={() => setTabStop(index)}
        onKeyDown={(event) => {
          const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
          if (!offset) return;
          event.preventDefault();
          buttons.current[(index + offset + buttonIds.length) % buttonIds.length]?.focus();
        }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const editor = store.editor(tab.id);
          if (editor && command.editor) runInEditor(editor, command.editor);
        }}
        aria-keyshortcuts={shortcut ? ariaKeyShortcut(shortcut) : undefined}
        title={shortcut ? `${label} (${formatAccelerator(shortcut)})` : label}
        className="mint-icon-btn"
      >
        <Icon name={icon} size={16} />
        <span className="sr-only">{label}</span>
      </button>
    );
  }

  return (
    <div
      role="toolbar"
      aria-label={t(tab.pane === "primary" ? "toolbar.left" : "toolbar.right", {
        name: tabName(t, tab),
      })}
      aria-orientation="horizontal"
      className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-(--mint-line) px-2 py-1"
    >
      {groups.map((group, index) => (
        <Fragment key={group[0]?.[0]}>
          {index > 0 && <span className="mint-divider shrink-0" aria-hidden="true" />}
          {group.map(([id, icon]) => button(id, icon))}
        </Fragment>
      ))}
    </div>
  );
}
