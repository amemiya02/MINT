import type { Settings } from "../settings/schema.ts";

export type WritingConnectionSetting =
  | "defaultWritingConnection"
  | "inlineCompletionModel"
  | "reviewWritingConnection"
  | "multiFileWritingConnection";

export const inheritWritingConnection = "default";

export function writingConnectionChoice(settings: Settings, setting: WritingConnectionSetting) {
  const choice = settings[setting];
  if (setting === "inlineCompletionModel")
    return choice === inheritWritingConnection ? settings.defaultWritingConnection : choice;
  return choice || settings.defaultWritingConnection;
}
