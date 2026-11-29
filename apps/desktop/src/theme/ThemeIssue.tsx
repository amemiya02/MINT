import { useState } from "react";
import { useT } from "../i18n/index.ts";
import type { ThemeIssue as Issue } from "./theme.ts";
import { useTheme } from "./useTheme.ts";

/** Why the chosen user theme is not in use, shown until that changes or the user dismisses it. */
export function ThemeIssue() {
  const t = useT();
  const { issue, folder } = useTheme();
  const [dismissed, setDismissed] = useState<Issue | null>(null);
  if (!issue || issue === dismissed) return null;

  return (
    <div
      role="alert"
      className="mint-notice mint-notice-error mint-notice-bar flex items-start justify-between gap-3"
    >
      <span>
        {issue.kind === "missing"
          ? t("theme.issue.missing", { name: issue.name, path: folder })
          : t("theme.issue.unreadable", { name: issue.name, reason: issue.reason })}
      </span>
      <button
        type="button"
        onClick={() => setDismissed(issue)}
        className="mint-btn mint-btn-sm -my-0.5 border-current/25 text-current"
      >
        {t("settings.dismiss")}
      </button>
    </div>
  );
}
