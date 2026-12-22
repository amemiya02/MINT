import { isCommandId, retiredCommands } from "../commands.ts";
import type { Translate } from "../i18n/index.ts";
import { isAccelerator } from "../keys.ts";
import type { SettingDefinition, ShortcutOverrides } from "./schema.ts";

type Kind = SettingDefinition["kind"];
type DefinitionOf<K extends Kind> = Extract<SettingDefinition, { readonly kind: K }>;

/** What MINT knows about one kind of setting, apart from its control in the settings window. */
interface KindRules<K extends Kind> {
  /** Whether `value` from settings.json is allowed for the setting. */
  isValid(definition: DefinitionOf<K>, value: unknown): boolean;
  /** What a valid value looks like, for the notice about an invalid one. */
  expected(definition: DefinitionOf<K>, t: Translate): string;
}

/**
 * Every kind of setting, in one place. The table is exhaustive, so a new kind
 * fails type checking until it says how to validate and describe its values.
 * (Its control in the settings window is the matching case in `SettingsDialog.tsx`.)
 */
const kinds: { readonly [K in Kind]: KindRules<K> } = {
  choice: {
    isValid: (definition, value) => definition.options.some((option) => option.value === value),
    expected: (definition, t) =>
      t("settings.expected.oneOf", {
        values: definition.options.map((o) => JSON.stringify(o.value)).join(", "),
      }),
  },
  folderToggle: {
    isValid: (_definition, value) =>
      Array.isArray(value) && value.every((path) => typeof path === "string"),
    expected: (_definition, t) => t("settings.expected.folders"),
  },
  toggle: {
    isValid: (_definition, value) => typeof value === "boolean",
    expected: (_definition, t) => t("settings.expected.toggle"),
  },
  number: {
    isValid: (definition, value) =>
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= definition.min &&
      value <= definition.max,
    expected: (definition, t) =>
      t("settings.expected.number", { min: String(definition.min), max: String(definition.max) }),
  },
  text: {
    isValid: (definition, value) =>
      typeof value === "string" && value.length <= definition.maxLength,
    expected: (definition, t) => t("settings.expected.text", { max: String(definition.maxLength) }),
  },
  // Its entries are checked one by one (`checkShortcuts`).
  shortcuts: {
    isValid: (_definition, value) =>
      typeof value === "object" && value !== null && !Array.isArray(value),
    expected: (_definition, t) => t("settings.expected.shortcuts"),
  },
};

/**
 * Sort out the entries of the `shortcuts` setting, so that one bad entry does not cost the user
 * the others. Entries for unknown commands, e.g. from a newer version of MINT, are kept as they
 * are; an invalid one gives way to its last valid value.
 */
export function checkShortcuts(value: object, previous: ShortcutOverrides) {
  const shortcuts: Record<string, string | null> = {};
  const invalid: string[] = [];
  const unknown: string[] = [];
  for (const [written, accelerator] of Object.entries(value)) {
    // A shortcut of a command that is gone goes to the one that took its place.
    const successor = Object.hasOwn(retiredCommands, written) ? retiredCommands[written] : written;
    if (!successor || (successor !== written && (accelerator === null || successor in value)))
      continue;
    const id = successor;
    const known = isCommandId(id);
    if (!known) unknown.push(id);
    if (
      !known ||
      accelerator === null ||
      (typeof accelerator === "string" && isAccelerator(accelerator))
    ) {
      shortcuts[id] = accelerator;
      continue;
    }
    invalid.push(id);
    const last = previous[id];
    if (last !== undefined) shortcuts[id] = last;
  }
  return { shortcuts, invalid, unknown };
}

/** The rules of a setting's kind. */
export function rulesOf(definition: SettingDefinition): KindRules<Kind> {
  // The table pairs each kind with its own rules; TypeScript cannot follow that through the union.
  return kinds[definition.kind] as unknown as KindRules<Kind>;
}
