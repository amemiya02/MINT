import { reasonOf } from "../errors.ts";
import type { Platform, SettingsFile, SettingsValues } from "../platform/platform.ts";
import { checkShortcuts, rulesOf } from "./kinds.ts";
import {
  type SettingDefinition,
  type SettingKey,
  type Settings,
  settingsSchema,
} from "./schema.ts";

/** Something wrong with settings.json that the user should be told about. */
export type SettingsIssue =
  /** The file is not valid JSON (or not an object): every setting keeps its last valid value. */
  | { readonly kind: "unreadable"; readonly reason: string }
  /** One value is not allowed: that setting keeps its last valid value. */
  | { readonly kind: "invalidValue"; readonly key: SettingKey }
  /** The same for the shortcut of one command. */
  | { readonly kind: "invalidShortcut"; readonly command: string }
  /** A key MINT does not know; it is ignored but kept in the file. */
  | { readonly kind: "unknownKey"; readonly key: string }
  /** A change made in MINT applies to this session only. */
  | { readonly kind: "writeFailed"; readonly reason: string };

export interface SettingsState {
  readonly settings: Settings;
  readonly issues: readonly SettingsIssue[];
  /** Absolute path of settings.json. */
  readonly path: string;
}

/**
 * Settings kept in sync with settings.json in both directions: `set` writes the
 * file, and edits made to the file by anyone are applied as they happen.
 */
export interface SettingsStore {
  getSnapshot(): SettingsState;
  subscribe(listener: () => void): () => void;
  set<K extends SettingKey>(key: K, value: Settings[K]): Promise<void>;
}

const keys = Object.keys(settingsSchema) as SettingKey[];

export const defaultSettings = Object.fromEntries(
  keys.map((key) => [key, settingsSchema[key].default]),
) as Settings;

export async function createSettingsStore(platform: Platform): Promise<SettingsStore> {
  const listeners = new Set<() => void>();
  let state: SettingsState = { settings: defaultSettings, issues: [], path: "" };

  const update = (next: Partial<SettingsState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  const apply = (file: SettingsFile) => {
    if (file.status === "invalid") {
      update({ issues: [{ kind: "unreadable", reason: file.message }] });
      return;
    }
    update(validate(file.status === "ok" ? file.values : {}, state.settings));
  };

  // Listen before the first read so no change is missed in between.
  platform.onSettingsChanged(apply);
  try {
    const [path, file] = await Promise.all([platform.settingsPath(), platform.readSettings()]);
    state = { ...state, path };
    apply(file);
  } catch (e) {
    // Never keep the app from starting: run on defaults and say why.
    apply({ status: "invalid", message: reasonOf(e) });
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async set(key, value) {
      update({
        settings: { ...state.settings, [key]: value },
        issues: state.issues.filter(
          (i) => i.kind !== "writeFailed" && !("key" in i && i.key === key),
        ),
      });
      try {
        await platform.patchSettings(key, value);
      } catch (e) {
        const others = state.issues.filter((i) => i.kind !== "writeFailed");
        update({ issues: [...others, { kind: "writeFailed", reason: reasonOf(e) }] });
      }
    },
  };
}

/**
 * Take every valid value from the file, the default for every absent key, and the
 * previous value for every invalid one.
 */
function validate(values: SettingsValues, previous: Settings) {
  const settings: Record<string, unknown> = {};
  const issues: SettingsIssue[] = [];
  for (const key of keys) {
    if (!(key in values)) {
      settings[key] = settingsSchema[key].default;
    } else if (isValid(settingsSchema[key], values[key])) {
      settings[key] = values[key];
    } else {
      settings[key] = previous[key];
      issues.push({ kind: "invalidValue", key });
    }
  }
  if ("shortcuts" in values && isValid(settingsSchema.shortcuts, values.shortcuts)) {
    const checked = checkShortcuts(values.shortcuts as object, previous.shortcuts);
    settings.shortcuts = checked.shortcuts;
    for (const command of checked.invalid) issues.push({ kind: "invalidShortcut", command });
    for (const id of checked.unknown) issues.push({ kind: "unknownKey", key: `shortcuts.${id}` });
  }
  for (const key of Object.keys(values)) {
    if (!(key in settingsSchema)) issues.push({ kind: "unknownKey", key });
  }
  return { settings: settings as Settings, issues };
}

function isValid(definition: SettingDefinition, value: unknown): boolean {
  return rulesOf(definition).isValid(definition, value);
}
