import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { Notice } from "../ui/Notice.tsx";
import type { ThemeIssue as Issue } from "./theme.ts";
import { useTheme } from "./useTheme.ts";

/** Why the chosen user theme is not in use, shown until that changes or the user dismisses it. */
export function ThemeIssue() {
  const t = useT();
  const { issue, folder } = useTheme();
  const [dismissed, setDismissed] = useState<Issue | null>(null);
  if (!issue || issue === dismissed) return null;

  return (
    <Notice onDismiss={() => setDismissed(issue)}>
      {issue.kind === "missing"
        ? t("theme.issue.missing", { name: issue.name, path: folder })
        : t("theme.issue.unreadable", { name: issue.name, reason: issue.reason })}
    </Notice>
  );
}
