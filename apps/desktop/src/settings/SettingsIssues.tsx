import { useState } from "react";
import { type Translate, useT } from "../i18n/index.ts";
import { Notice } from "../ui/Notice.tsx";
import { rulesOf } from "./kinds.ts";
import { settingsSchema } from "./schema.ts";
import type { SettingsIssue } from "./settings.ts";
import { useSettings } from "./useSettings.ts";

/** Problems with settings.json, shown until the file changes again or the user dismisses them. */
export function SettingsIssues() {
  const t = useT();
  const { issues } = useSettings();
  const [dismissed, setDismissed] = useState<readonly SettingsIssue[] | null>(null);
  if (issues.length === 0 || issues === dismissed) return null;

  return (
    <Notice onDismiss={() => setDismissed(issues)}>
      <ul className="flex flex-col gap-0.5">
        {issues.map((issue) => {
          const text = describeIssue(issue, t);
          return <li key={text}>{text}</li>;
        })}
      </ul>
    </Notice>
  );
}

function describeIssue(issue: SettingsIssue, t: Translate): string {
  switch (issue.kind) {
    case "unreadable":
      return t("settings.issue.unreadable", { reason: issue.reason });
    case "invalidValue":
      return t("settings.issue.invalidValue", {
        key: issue.key,
        expected: rulesOf(settingsSchema[issue.key]).expected(settingsSchema[issue.key], t),
      });
    case "invalidShortcut":
      return t("settings.issue.invalidValue", {
        key: `shortcuts.${issue.command}`,
        expected: t("settings.expected.shortcut"),
      });
    case "unknownKey":
      return t("settings.issue.unknownKey", { key: issue.key });
    case "writeFailed":
      return t("settings.issue.writeFailed", { reason: issue.reason });
  }
}
