import type { MessageKey } from "../i18n/index.ts";
import type { IconName } from "../ui/Icon.tsx";
import type { SettingKey } from "./schema.ts";

/**
 * How the settings window lays the settings out: sections in the sidebar, and
 * titled groups of rows within each. `schema.ts` says what each setting is;
 * this says where it is shown.
 *
 * A group lists settings by key. `block` names a part that is more than one
 * row and draws itself: the connection lists, the plugins, the shortcuts.
 */
export type SettingsBlock = "modelConnections" | "externalAgents" | "plugins";

export interface SettingsGroup {
  readonly title?: MessageKey;
  readonly keys?: readonly SettingKey[];
  readonly blocks?: readonly SettingsBlock[];
}

export interface SettingsSection {
  readonly id: string;
  readonly title: MessageKey;
  readonly icon: IconName;
  /** Shown under the section title. */
  readonly intro?: MessageKey;
  /** The section's one part draws the heading itself (it names a landmark there). */
  readonly selfTitled?: true;
  readonly groups: readonly SettingsGroup[];
}

export const settingsSections = [
  {
    id: "general",
    title: "settings.section.general",
    icon: "sliders",
    groups: [{ keys: ["language", "autosave", "checkForUpdates"] }],
  },
  {
    id: "appearance",
    title: "settings.section.appearance",
    icon: "palette",
    groups: [
      { title: "settings.group.interface", keys: ["appearance", "theme"] },
      {
        title: "settings.group.typography",
        keys: ["fontFamily", "fontSize", "lineHeight", "contentWidth"],
      },
    ],
  },
  {
    id: "editing",
    title: "settings.section.editing",
    icon: "pen",
    groups: [
      {
        title: "settings.group.modes",
        keys: ["formattingToolbar", "focusMode", "typewriterMode", "vimMode", "spellcheck"],
      },
      {
        title: "settings.group.syntax",
        keys: [
          "extendedToc",
          "extendedHighlight",
          "extendedSuperscript",
          "extendedSubscript",
          "wikilinkFolders",
        ],
      },
      { title: "settings.group.assets", keys: ["assetFolder", "assetFolderPath"] },
    ],
  },
  {
    id: "ai",
    title: "settings.section.ai",
    icon: "textCursor",
    intro: "settings.ai.intro",
    groups: [
      { title: "settings.group.connections", blocks: ["modelConnections", "externalAgents"] },
      {
        title: "settings.group.routing",
        keys: [
          "defaultWritingConnection",
          "inlineCompletionModel",
          "reviewWritingConnection",
          "multiFileWritingConnection",
        ],
      },
      { title: "settings.group.proofreading", keys: ["proofreading", "proofreadingModel"] },
    ],
  },
  {
    id: "plugins",
    title: "plugin.title",
    icon: "puzzle",
    selfTitled: true,
    groups: [{ blocks: ["plugins"] }],
  },
  {
    id: "shortcuts",
    title: "settings.shortcuts",
    icon: "keyboard",
    selfTitled: true,
    groups: [{ keys: ["shortcuts"] }],
  },
] as const satisfies readonly SettingsSection[];

/** Every setting must be placed in a section; this fails to typecheck when one is not. */
type Placed = (typeof settingsSections)[number]["groups"][number] extends infer G
  ? G extends { readonly keys: readonly (infer K)[] }
    ? K
    : never
  : never;
type Unplaced = Exclude<SettingKey, Placed>;
export const everySettingIsPlaced: Unplaced extends never ? true : Unplaced = true;
