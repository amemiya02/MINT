import { useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import {
  buildMenu,
  type CommandId,
  findCommand,
  runInEditor,
  type ShellCommandId,
} from "../commands.ts";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { useSettings } from "../settings/useSettings.ts";
import type { TabStore } from "../tabs/tab-store.ts";

/**
 * Runs commands and keeps the application menu, and with it the shortcuts, up to
 * date. Editor commands run on the active document, the others go to `handlers`.
 */
export function useWindowCommands(
  platform: Platform,
  store: TabStore,
  handlers: Record<ShellCommandId, () => void>,
  /** False while the settings window records a shortcut: pressing it must run nothing. */
  shortcutsActive: boolean,
): (id: CommandId) => void {
  const t = useT();
  const latest = useRef(handlers);
  latest.current = handlers;
  const run = useMemo(
    () => (id: CommandId) => {
      const { editor: invocation } = findCommand(id);
      if (!invocation) {
        latest.current[id as ShellCommandId]();
        return;
      }
      const { activeId } = store.getState();
      const editor = activeId === null ? null : store.editor(activeId);
      if (editor) runInEditor(editor, invocation);
    },
    [store],
  );

  const { shortcuts } = useSettings().settings;
  // Unrelated settings.json reloads allocate a fresh object; only different shortcuts matter.
  const shortcutsKey = JSON.stringify(shortcuts);
  useEffect(() => {
    const overrides = JSON.parse(shortcutsKey) as typeof shortcuts;
    // What a command opens must have the keyboard before the next key arrives, which would
    // otherwise go into the document. React draws at once only for events of the page.
    const runNow = (id: CommandId) => flushSync(() => run(id));
    void platform.setMenu(buildMenu(t, runNow, overrides, shortcutsActive));
  }, [platform, t, run, shortcutsKey, shortcutsActive]);
  return run;
}
