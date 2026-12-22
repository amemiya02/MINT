import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { Button } from "./controls.tsx";

const tones = {
  error: "mint-notice-error",
  warning: "mint-notice-warn",
  info: "",
} as const;

/** A message laid across the top of the window or a pane, with what the user can do about it. */
export function Notice({
  tone = "error",
  children,
  actions = [],
  onDismiss,
}: {
  /** An error or a warning is announced at once; `info` waits its turn. */
  readonly tone?: keyof typeof tones;
  readonly children: ReactNode;
  /** Buttons, named by their labels. */
  readonly actions?: readonly {
    readonly label: string;
    readonly run: () => void;
    readonly primary?: boolean;
  }[];
  readonly onDismiss?: () => void;
}) {
  const t = useT();
  return (
    <div
      role={tone === "info" ? "status" : "alert"}
      className={`mint-notice mint-notice-bar flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 ${tones[tone]}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {(actions.length > 0 || onDismiss) && (
        <span className="flex shrink-0 gap-2">
          {actions.map(({ label, run, primary }) => (
            <Button
              key={label}
              onClick={run}
              className={`mint-btn-sm ${primary ? "mint-btn-primary" : ""}`}
            >
              {label}
            </Button>
          ))}
          {onDismiss && (
            <Button
              onClick={onDismiss}
              className="mint-btn-sm -my-0.5 border-current/25 text-current"
            >
              {t("notice.dismiss")}
            </Button>
          )}
        </span>
      )}
    </div>
  );
}
