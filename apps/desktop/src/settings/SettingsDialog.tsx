import { Fragment, useEffect, useId, useRef, useState } from "react";
import { ExternalAgentSettings } from "../ai/ExternalAgentPanel.tsx";
import type { ExternalAgent } from "../ai/external-agent.ts";
import { ModelConnections, useModelConnections } from "../ai/ModelConnections.tsx";
import type { SavedModelConnection } from "../ai/model.ts";
import { WritingConnectionControl } from "../ai/WritingConnectionControl.tsx";
import { type WritingConnectionSetting, writingRecipients } from "../ai/writing-recipients.ts";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { PluginSettings } from "../plugins/Plugins.tsx";
import { builtinThemes, findBuiltinTheme } from "../theme/catalog.ts";
import { ThemeOptions } from "../theme/ThemeOptions.tsx";
import { useTheme } from "../theme/useTheme.ts";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { ShortcutsSettings } from "./ShortcutsSettings.tsx";
import {
  type SettingDefinition,
  type SettingKey,
  settingsSchema,
  type TextSetting,
} from "./schema.ts";
import { type SettingsBlock, type SettingsSection, settingsSections } from "./sections.ts";
import { useSettings, useSettingsStore } from "./useSettings.ts";

interface SettingsDialogProps {
  readonly platform: Platform;
  readonly folder: string | null;
  readonly onClose: () => void;
  /** Open settings.json as a document. */
  readonly onOpenFile: (path: string) => void;
  /** Told when a shortcut starts and stops being recorded: no shortcut may run meanwhile. */
  readonly onRecordingShortcut: (recording: boolean) => void;
}

/** The settings window: a section list beside one scrolling page of every setting. */
export function SettingsDialog({
  platform,
  folder,
  onClose,
  onOpenFile,
  onRecordingShortcut,
}: SettingsDialogProps) {
  const t = useT();
  const { path } = useSettings();
  const models = useModelConnections(platform);
  const [agents, setAgents] = useState<ExternalAgent[] | null>(null);
  const [agentLoadFailed, setAgentLoadFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void platform.externalAgent.saved().then(
      (saved) => {
        if (!current) return;
        setAgentLoadFailed(false);
        setAgents(saved);
      },
      () => {
        if (!current) return;
        setAgentLoadFailed(true);
        setAgents([]);
      },
    );
    return () => {
      current = false;
    };
  }, [platform]);
  const available =
    models.connections && agents
      ? writingRecipients(platform, models.connections, agents).available
      : null;
  const readOnly =
    models.connections && agents
      ? writingRecipients(platform, models.connections, agents, "readOnly").available
      : null;
  const { close, props: dialogProps } = useModalDialog(onClose);
  const titleId = useId();
  const baseId = useId();
  const sectionId = (id: string) => `${baseId}-${id}`;

  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = (...texts: string[]) =>
    !needle || texts.some((text) => text.toLowerCase().includes(needle));

  // The section the page is scrolled to; the sidebar marks it.
  const page = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string>(settingsSections[0].id);
  // The section chosen in the sidebar stays marked while its heading is in view, even when
  // the page cannot scroll it to the top (a short last section).
  const jumped = useRef<string | null>(null);
  function followScroll() {
    const view = page.current;
    if (!view) return;
    const target = jumped.current && document.getElementById(sectionId(jumped.current));
    if (target && target.offsetTop < view.scrollTop + view.clientHeight - 48) {
      if (target.offsetTop >= view.scrollTop - 16) return;
    }
    jumped.current = null;
    const atEnd = view.scrollTop + view.clientHeight >= view.scrollHeight - 2;
    let current: string | undefined;
    for (const section of view.querySelectorAll<HTMLElement>("[data-settings-section]")) {
      if (current === undefined || atEnd || section.offsetTop <= view.scrollTop + 32)
        current = section.dataset.settingsSection;
    }
    if (current) setActive(current);
  }
  function goTo(id: string) {
    const section = document.getElementById(sectionId(id));
    if (!section || !page.current) return;
    jumped.current = id;
    page.current.scrollTop = section.offsetTop - 12;
    setActive(id);
  }

  function row(key: SettingKey) {
    const definition = settingsSchema[key];
    if (definition.kind === "shortcuts")
      return <ShortcutsSettings key={key} onRecording={onRecordingShortcut} />;
    if (definition.kind === "text" && definition.optionsFrom === "writingConnections")
      return (
        <WritingConnectionControl
          key={key}
          setting={key as WritingConnectionSetting}
          platform={platform}
          available={
            key === "inlineCompletionModel" || key === "reviewWritingConnection"
              ? readOnly
              : available
          }
        />
      );
    return (
      <SettingControl key={key} settingKey={key} folder={folder} models={models.connections} />
    );
  }

  function block(name: SettingsBlock) {
    switch (name) {
      case "modelConnections":
        return <ModelConnections key={name} platform={platform} models={models} />;
      case "externalAgents":
        return (
          <Fragment key={name}>
            <ExternalAgentSettings
              platform={platform.externalAgent}
              onConnectionsChanged={(connections) => {
                setAgentLoadFailed(false);
                setAgents(connections);
              }}
            />
            {agentLoadFailed && (
              <p role="alert" className="mint-notice mint-notice-error">
                {t("agent.loadFailed")}
              </p>
            )}
          </Fragment>
        );
      case "plugins":
        return <PluginSettings key={name} platform={platform} />;
    }
  }

  const sections = (settingsSections as readonly SettingsSection[])
    .map((section) => {
      const title = t(section.title);
      const groups = section.groups
        .map((group) => {
          const heading = group.title ? t(group.title) : "";
          const keys = (group.keys ?? []).filter(
            (key) =>
              // A per-folder setting has nothing to show without a working folder.
              (settingsSchema[key].kind !== "folderToggle" || folder) &&
              matches(title, heading, t(settingsSchema[key].label, { folder: folder ?? "" })),
          );
          const blocks = (group.blocks ?? []).filter(() => matches(title, heading));
          return { group, heading, keys, blocks };
        })
        .filter(({ keys, blocks }) => keys.length + blocks.length > 0);
      return { section, title, groups };
    })
    .filter(({ groups }) => groups.length > 0);

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      className="mint-dialog m-auto h-[min(40rem,calc(100%-2rem))] w-[min(54rem,calc(100%-2rem))] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden p-0 open:grid sm:grid-cols-[13rem_minmax(0,1fr)] sm:grid-rows-1"
    >
      <div className="flex min-h-0 flex-col gap-3 border-(--mint-line) bg-(--mint-surface) p-3 max-sm:border-b sm:border-e">
        <div className="flex items-center justify-between ps-2">
          <h2 id={titleId} className="mint-dialog-title">
            {t("settings.title")}
          </h2>
          <button type="button" onClick={close} className="mint-icon-btn sm:hidden">
            <Icon name="close" />
            <span className="sr-only">{t("settings.close")}</span>
          </button>
        </div>
        <label className="relative block">
          <span className="sr-only">{t("settings.search")}</span>
          <Icon
            name="search"
            size={14}
            className="pointer-events-none absolute start-2 top-1/2 -translate-y-1/2 text-(--mint-muted)"
          />
          <input
            type="search"
            value={query}
            placeholder={t("settings.search")}
            onChange={(event) => setQuery(event.currentTarget.value)}
            className="mint-field w-full bg-(--mint-bg) ps-7"
          />
        </label>
        <nav
          aria-label={t("settings.sections")}
          className="mint-scroll flex gap-0.5 overflow-auto max-sm:pb-1 sm:flex-col"
        >
          {sections.map(({ section, title }) => (
            <a
              key={section.id}
              href={`#${sectionId(section.id)}`}
              aria-current={active === section.id ? "true" : undefined}
              onClick={(event) => {
                event.preventDefault();
                goTo(section.id);
              }}
              className="mint-nav-item max-sm:w-auto max-sm:shrink-0"
            >
              <Icon name={section.icon} />
              {title}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex flex-col items-start gap-1.5 px-2 max-sm:hidden">
          <span className="mint-hint w-full truncate" title={path}>
            {t("settings.storedIn", { path })}
          </span>
          <button
            type="button"
            onClick={() => {
              close();
              onOpenFile(path);
            }}
            className="mint-link"
          >
            {t("settings.openFile")}
          </button>
        </div>
      </div>
      <div className="relative flex min-h-0 min-w-0 flex-col">
        <button
          type="button"
          onClick={close}
          className="mint-icon-btn absolute end-3 top-3 z-10 max-sm:hidden"
        >
          <Icon name="close" />
          <span className="sr-only">{t("settings.close")}</span>
        </button>
        <div
          ref={page}
          onScroll={followScroll}
          className="mint-scroll relative flex min-h-0 flex-1 flex-col gap-9 overflow-y-auto px-7 pt-6 pb-10 sm:pe-12"
        >
          {sections.map(({ section, title, groups }) => (
            <section
              key={section.id}
              id={sectionId(section.id)}
              data-settings-section={section.id}
              className="flex flex-col gap-4"
            >
              {!section.selfTitled && (
                <div className="flex flex-col gap-1 pe-8">
                  <h3 className="mint-section-title">{title}</h3>
                  {section.intro && <p className="mint-hint max-w-[60ch]">{t(section.intro)}</p>}
                </div>
              )}
              {groups.map(({ group, heading, keys, blocks }) => (
                <div key={heading || section.id} className="flex flex-col gap-2">
                  {group.title && <h4 className="mint-group-title">{heading}</h4>}
                  {blocks.map(block)}
                  {keys.some((key) => settingsSchema[key].kind === "shortcuts")
                    ? keys.map(row)
                    : keys.length > 0 && <div className="mint-group">{keys.map(row)}</div>}
                </div>
              ))}
            </section>
          ))}
          {sections.length === 0 && (
            <p className="mint-hint py-10 text-center">{t("settings.noResults", { query })}</p>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** The control for one setting, chosen by its kind. */
function SettingControl({
  settingKey,
  folder,
  models,
}: {
  readonly settingKey: SettingKey;
  readonly folder: string | null;
  readonly models: readonly SavedModelConnection[] | null;
}) {
  const t = useT();
  const store = useSettingsStore();
  const { settings } = useSettings();
  const id = useId();
  // Widened on purpose: the control must handle every kind, not just today's settings.
  const definition = settingsSchema[settingKey] as SettingDefinition;
  const value: unknown = settings[settingKey];
  // Each kind's control only produces values of that kind, so this cast is safe.
  const set = (next: unknown) => void store.set(settingKey, next as never);

  let control: React.ReactNode;
  let help: React.ReactNode;
  switch (definition.kind) {
    case "choice":
      control = (
        <select
          id={id}
          value={String(value)}
          onChange={(e) => set(e.target.value)}
          className="mint-field w-56 max-w-[55%]"
        >
          {definition.options.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.label)}
            </option>
          ))}
        </select>
      );
      break;
    case "folderToggle": {
      if (!folder) return null;
      const folders = value as readonly string[];
      control = (
        <input
          id={id}
          type="checkbox"
          checked={folders.includes(folder)}
          onChange={(e) =>
            set(e.target.checked ? [...folders, folder] : folders.filter((path) => path !== folder))
          }
          className="mint-switch"
        />
      );
      break;
    }
    case "toggle":
      control = (
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          onChange={(e) => set(e.target.checked)}
          className="mint-switch"
        />
      );
      break;
    case "number":
      control = (
        <input
          id={id}
          type="number"
          value={Number(value)}
          min={definition.min}
          max={definition.max}
          step={definition.step}
          onChange={(e) => {
            const next = e.target.valueAsNumber;
            if (next >= definition.min && next <= definition.max) set(next);
          }}
          className="mint-field w-24 tabular-nums"
        />
      );
      break;
    case "text":
      if (definition.optionsFrom === "themes") {
        control = <ThemeSelect id={id} value={String(value)} onChange={set} />;
      } else if (definition.optionsFrom === "models") {
        const selected = models?.find((model) => model.id === value);
        control = (
          <select
            id={id}
            aria-describedby={`${id}-hint`}
            className="mint-field w-56 max-w-[55%]"
            disabled={!models}
            value={String(value)}
            onChange={(event) => set(event.target.value)}
          >
            <option value="">{t("settings.proofreadingModel.none")}</option>
            {models?.map((model) => (
              <option key={model.id} value={model.id} title={model.address}>
                {model.name}
              </option>
            ))}
            {Boolean(value) && !selected && (
              <option value={String(value)} disabled>
                {t("settings.modelUnavailable")}
              </option>
            )}
          </select>
        );
        help = (
          <p id={`${id}-hint`} className="mint-hint">
            {t("settings.proofreadingModel.hint")}
            {selected && (
              <span className="block">
                {t("settings.modelRecipient", { address: selected.address })}
              </span>
            )}
          </p>
        );
      } else {
        control = (
          <TextField id={id} definition={definition} value={String(value)} onChange={set} />
        );
      }
      break;
    case "shortcuts":
      // A list of its own (see ShortcutsSettings), not a single control.
      return null;
  }

  return (
    <div className="mint-row">
      <div className="mint-row-main">
        <label htmlFor={id} className="min-w-0">
          {t(definition.label, { folder: folder ?? "" })}
        </label>
        {control}
      </div>
      {definition.kind === "text" && definition.optionsFrom === "themes" && (
        <>
          <ThemeSwatchGallery
            value={String(value)}
            appearance={settings.appearance}
            onChange={set}
          />
          <ThemeFolderHint />
        </>
      )}
      {help}
    </div>
  );
}

/** A text field that applies its value when the user is done (Enter or leaving it), not on every keystroke. */
function TextField({
  id,
  definition,
  value,
  onChange,
}: {
  readonly id: string;
  readonly definition: TextSetting;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  // Follow changes made elsewhere (e.g. settings.json edited by hand).
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  return (
    <input
      id={id}
      type="text"
      value={draft}
      maxLength={definition.maxLength}
      placeholder={definition.placeholder ? t(definition.placeholder) : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      className="mint-field w-56 max-w-[55%]"
    />
  );
}

/** The built-in themes and every user theme in the theme folder. */
function ThemeSelect({
  id,
  value,
  onChange,
}: {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const t = useT();
  const { themes } = useTheme();
  const builtin = findBuiltinTheme(value);
  return (
    <select
      id={id}
      value={builtin?.id ?? value}
      onChange={(e) => onChange(e.target.value)}
      className="mint-field w-56 max-w-[55%]"
    >
      <ThemeOptions customThemes={themes} />
      {!builtin && !themes.includes(value) && (
        <option value={value}>{t("settings.theme.missing", { name: value })}</option>
      )}
    </select>
  );
}

function ThemeSwatchGallery({
  value,
  appearance,
  onChange,
}: {
  readonly value: string;
  readonly appearance: "system" | "light" | "dark";
  readonly onChange: (id: string) => void;
}) {
  const activeId = findBuiltinTheme(value)?.id ?? value;
  const isDark =
    appearance === "dark" ||
    (appearance === "system" &&
      typeof document !== "undefined" &&
      document.documentElement.dataset.appearance === "dark");
  return (
    <div className="mint-scroll mt-1.5 grid max-h-[214px] grid-cols-3 gap-1.5 overflow-y-auto p-1 sm:grid-cols-4">
      {builtinThemes.map((theme) => {
        const swatch = isDark ? theme.swatches.dark : theme.swatches.light;
        const active = activeId === theme.id;
        return (
          <button
            key={theme.id}
            type="button"
            aria-pressed={active}
            title={theme.label}
            onClick={() => onChange(theme.id)}
            className={`group flex flex-col gap-1.5 rounded-(--mint-radius-s) border p-1.5 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-(--mint-accent) ${
              active
                ? "border-(--mint-accent) bg-(--mint-accent-soft) ring-1 ring-(--mint-accent)"
                : "border-(--mint-line) bg-(--mint-bg) hover:border-(--mint-border)"
            }`}
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-full overflow-hidden rounded-[4px] border"
              style={{ backgroundColor: swatch.bg, borderColor: swatch.border }}
            >
              <span
                className="h-full w-1/4 shrink-0 border-r"
                style={{ backgroundColor: swatch.sidebarBg, borderColor: swatch.border }}
              />
              <span className="flex flex-1 flex-col justify-center gap-1 px-1.5">
                <span
                  className="h-1 w-3/4 rounded-full"
                  style={{ backgroundColor: swatch.accent }}
                />
                <span
                  className="h-[3px] w-full rounded-full opacity-60"
                  style={{ backgroundColor: swatch.fg }}
                />
                <span
                  className="h-[3px] w-2/3 rounded-full opacity-35"
                  style={{ backgroundColor: swatch.fg }}
                />
              </span>
            </span>
            <span className="flex items-center justify-between gap-1 px-0.5">
              <span className="truncate text-[11px] font-medium text-(--mint-fg)">
                {theme.label}
              </span>
              {active && <Icon name="check" size={11} className="shrink-0 text-(--mint-accent)" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ThemeFolderHint() {
  const t = useT();
  const { folder } = useTheme();
  if (!folder) return null;
  return (
    <p className="mint-hint truncate" title={folder}>
      {t("settings.theme.folder", { path: folder })}
    </p>
  );
}
