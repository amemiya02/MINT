import { useMemo, useState } from "react";
import { type Command, type CommandId, commands, shortcutOf } from "../commands.ts";
import { createTranslator, useT } from "../i18n/index.ts";
import { ariaKeyShortcut, formatAccelerator } from "../keys.ts";
import { dailyJournal } from "../plugins/host.ts";
import { useInstallations } from "../plugins/Plugins.tsx";
import {
  createFuzzyMatcher,
  type FuzzyMatch,
  type PreparedFuzzyTarget,
  prepareFuzzyTarget,
} from "../quick-open/fuzzy.ts";
import { useSettings } from "../settings/useSettings.ts";
import { FuzzyPickerDialog, highlightFuzzyMatch } from "../ui/FuzzyPickerDialog.tsx";

export interface CommandPaletteProps {
  /** Run the chosen command; called after the palette has closed. */
  readonly onRun: (id: CommandId) => void;
  readonly onJournal: (id: string) => void;
  readonly onTemplate: (id: string, name: string) => void;
  readonly onClose: () => void;
}

const enT = createTranslator("en");

interface Entry {
  readonly id: string;
  readonly run: () => void;
  readonly accelerator?: string | undefined;
  readonly title: string;
  readonly target: PreparedFuzzyTarget;
  readonly fallbackTitle?: string | undefined;
  readonly fallbackTarget?: PreparedFuzzyTarget | undefined;
}

interface Result extends Entry {
  readonly match: FuzzyMatch;
  readonly matchedFallback: boolean;
}

function withFallback(title: string, fallbackTitle: string) {
  return fallbackTitle !== title
    ? { fallbackTitle, fallbackTarget: prepareFuzzyTarget(fallbackTitle) }
    : {};
}

/** Command palette: fuzzy-search every registered command by name and run one. */
export function CommandPalette({ onRun, onJournal, onTemplate, onClose }: CommandPaletteProps) {
  const t = useT();
  const plugins = useInstallations();
  const { shortcuts } = useSettings().settings;
  const [query, setQuery] = useState("");

  const entries = useMemo(() => {
    const items: Entry[] = [];
    for (const command of commands as readonly Command[]) {
      // The palette does not list itself.
      if (command.id === "view.commandPalette") continue;
      const title = t(command.title);
      items.push({
        id: command.id,
        title,
        target: prepareFuzzyTarget(title),
        ...withFallback(title, enT(command.title)),
        accelerator: shortcutOf(command, shortcuts),
        run: () => onRun(command.id),
      });
    }
    for (const { enabled, manifest } of plugins) {
      if (!enabled) continue;
      if (manifest.journalTemplate !== undefined) {
        const title =
          manifest.id === dailyJournal.id
            ? t("journal.open")
            : t("journal.openPackage", { name: manifest.name });
        const fallback =
          manifest.id === dailyJournal.id
            ? enT("journal.open")
            : enT("journal.openPackage", { name: manifest.name });
        items.push({
          id: `journal:${manifest.id}`,
          title,
          target: prepareFuzzyTarget(title),
          ...withFallback(title, fallback),
          run: () => onJournal(manifest.id),
        });
      }
      for (const template of manifest.templates ?? []) {
        const title = t("plugin.insertTemplate", { name: template.name });
        items.push({
          id: `plugin:${manifest.id}:${template.name}`,
          title,
          target: prepareFuzzyTarget(title),
          ...withFallback(title, enT("plugin.insertTemplate", { name: template.name })),
          run: () => onTemplate(manifest.id, template.name),
        });
      }
    }
    return items;
  }, [t, onRun, onJournal, onTemplate, plugins, shortcuts]);

  const results = useMemo(() => {
    const matcher = createFuzzyMatcher(query);
    const found: Result[] = [];
    for (const entry of entries) {
      const match = matcher.matchPrepared(entry.target);
      if (match) {
        found.push({ ...entry, match, matchedFallback: false });
      } else if (!matcher.empty && entry.fallbackTarget) {
        const fallback = matcher.matchPrepared(entry.fallbackTarget);
        if (fallback) found.push({ ...entry, match: fallback, matchedFallback: true });
      }
    }
    // Registry order without a query; best match first with one.
    return matcher.empty ? found : found.sort((a, b) => b.match.score - a.match.score);
  }, [entries, query]);

  return (
    <FuzzyPickerDialog
      title={t("commandPalette.title")}
      placeholder={t("commandPalette.placeholder")}
      query={query}
      onQueryChange={setQuery}
      results={results}
      emptyMessage={t("commandPalette.noMatches")}
      getKey={(result) => result.id}
      getOptionAttrs={(result) => ({
        "data-command": result.id,
        ...(result.accelerator
          ? { "aria-keyshortcuts": ariaKeyShortcut(result.accelerator) }
          : undefined),
      })}
      renderItem={(result) => (
        <>
          <span className="truncate">
            {result.matchedFallback
              ? result.title
              : highlightFuzzyMatch(result.title, result.match.positions)}
          </span>
          {result.matchedFallback && result.fallbackTitle && (
            <span className="truncate text-xs text-(--mint-muted)">
              {highlightFuzzyMatch(result.fallbackTitle, result.match.positions)}
            </span>
          )}
          {result.accelerator && (
            <kbd className="mint-kbd ml-auto shrink-0">{formatAccelerator(result.accelerator)}</kbd>
          )}
        </>
      )}
      onSelect={(result) => result.run()}
      onClose={onClose}
    />
  );
}
