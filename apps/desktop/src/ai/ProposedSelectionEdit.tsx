import { renderHtml } from "@mint/markdown";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { useDialect } from "../settings/useDialect.ts";
import { Button } from "../ui/controls.tsx";
import { Icon, type IconName } from "../ui/Icon.tsx";
import { InlineMessage } from "./InlineMessage.tsx";
import type { EditStatus } from "./writing-tasks.ts";

export function ProposedSelectionEdit({
  before,
  after,
  status,
  statusLabel,
  showAppliedComparison,
  label,
  icon,
  source,
  review,
  current,
  blocked,
  replyExcerpt,
  busy,
  applyDisabled,
  conversation,
  recipient,
  onApply,
  onDiscard,
  onRestore,
  onRevert,
  onKeepCurrent,
  onRewrite,
}: {
  readonly before: string;
  readonly after: string;
  readonly status: EditStatus;
  readonly statusLabel?: string | undefined;
  readonly showAppliedComparison?: boolean | undefined;
  readonly label: string;
  readonly icon?: IconName | undefined;
  readonly source: boolean;
  readonly review?: { readonly before: string; readonly after: string };
  readonly current?: string | undefined;
  readonly blocked?: "disk" | "boundaries" | undefined;
  readonly replyExcerpt?: boolean;
  readonly busy?: boolean;
  readonly applyDisabled?: boolean;
  readonly conversation?: ReactNode;
  readonly recipient?: string;
  readonly onApply?: (() => void) | undefined;
  readonly onDiscard?: (() => void) | undefined;
  readonly onRestore?: (() => void) | undefined;
  readonly onRevert?: (() => void) | undefined;
  readonly onKeepCurrent?: (() => void) | undefined;
  readonly onRewrite?: ((instruction: string) => Promise<boolean>) | undefined;
}) {
  const t = useT();
  const [rewriting, setRewriting] = useState(false);
  const proposal = useRef<HTMLFieldSetElement>(null);
  const restoring = useRef(false);
  useEffect(() => {
    if (status !== "preview" || !restoring.current) return;
    restoring.current = false;
    proposal.current?.focus({ preventScroll: true });
  }, [status]);

  const restore = onRestore && (
    <Button
      icon="undo"
      disabled={busy}
      onClick={() => {
        restoring.current = !review;
        onRestore();
      }}
    >
      {t("writing.review.restore")}
    </Button>
  );
  const statusBadge = `mint-badge h-auto min-h-[18px] max-w-full py-0.5 whitespace-normal ${
    status === "applied" ? "mint-badge-success" : ""
  }`;

  if (
    !review &&
    ((status === "applied" && !showAppliedComparison) ||
      status === "discarded" ||
      status === "reverted" ||
      status === "kept")
  ) {
    return (
      <fieldset aria-label={label} className="mint-card flex flex-col items-start gap-2 p-2.5">
        <p className={statusBadge}>{statusLabel ?? t(`writing.edit.${status}`)}</p>
        {status !== "kept" && (
          <pre className="mint-pre mint-scroll w-full text-(--mint-muted)">{after}</pre>
        )}
        {conversation}
        {restore}
      </fieldset>
    );
  }

  const comparingReversion = status === "applied" && current !== undefined;
  const beforeLabel = t(
    review && (current ?? before)
      ? "writing.review.removed"
      : replyExcerpt
        ? "writing.reply.current"
        : current === undefined
          ? "writing.edit.before"
          : "writing.edit.current",
  );
  const afterLabel = t(
    review && after
      ? "writing.review.added"
      : replyExcerpt
        ? "writing.reply.selected"
        : comparingReversion
          ? "writing.edit.before"
          : status === "applied"
            ? "writing.edit.appliedText"
            : "writing.edit.after",
  );
  return (
    <fieldset
      ref={proposal}
      tabIndex={-1}
      aria-label={label}
      className="mint-card @container flow-root"
    >
      <legend className="float-left me-2 flex max-w-full items-start gap-1.5 p-0 text-[13px] leading-[18px] font-medium wrap-anywhere">
        {icon && <Icon name={icon} size={14} className="mt-0.5 shrink-0 text-(--mint-muted)" />}
        {label}
      </legend>
      {status !== "preview" && (
        <p className={`${statusBadge} float-right`}>{statusLabel ?? t(`writing.edit.${status}`)}</p>
      )}
      <div className="clear-both space-y-2 pt-2">
        {(current !== undefined || blocked) && (
          <p role="alert" className="mint-notice mint-notice-warn">
            {t(
              replyExcerpt
                ? "writing.reply.conflict"
                : status === "applied"
                  ? "writing.edit.revertConflict"
                  : "writing.edit.conflict",
            )}
          </p>
        )}
        {blocked && (
          <p className="mint-notice mint-notice-error">{t(`writing.edit.blocked.${blocked}`)}</p>
        )}
        <div className="grid gap-2 @min-[35rem]:grid-cols-2">
          <section
            aria-label={review ? beforeLabel : undefined}
            className="mint-diff-side mint-diff-removed"
          >
            <p className="mint-label mb-1">{beforeLabel}</p>
            {replyExcerpt && current === "" ? (
              <p className="text-(--mint-muted)">{t("writing.reply.emptySelection")}</p>
            ) : (
              <Excerpt
                text={!source && review ? review.before : (current ?? before)}
                source={source}
              />
            )}
          </section>
          <section
            aria-label={review ? afterLabel : undefined}
            className="mint-diff-side mint-diff-added"
          >
            <p className="mint-label mb-1">{afterLabel}</p>
            <Excerpt
              text={!source && review ? review.after : comparingReversion ? before : after}
              source={source}
            />
          </section>
        </div>
        {current !== undefined && (
          <details className="mint-disclosure">
            <summary>
              {t(
                replyExcerpt
                  ? "writing.reply.original"
                  : comparingReversion
                    ? "writing.edit.appliedText"
                    : "writing.edit.before",
              )}
            </summary>
            <div className="border-s-2 border-(--mint-line) ps-2.5 text-[13px]">
              <Excerpt text={comparingReversion ? after : before} source={source} />
            </div>
          </details>
        )}
        <div className="flex flex-wrap gap-1.5 empty:hidden">
          {onApply && (
            <Button
              icon="check"
              className="mint-btn-accept"
              disabled={busy || applyDisabled}
              onClick={onApply}
            >
              {t(current === undefined ? "writing.edit.apply" : "writing.edit.applyCompared")}
            </Button>
          )}
          {onDiscard && (
            <Button icon="close" className="mint-btn-danger" disabled={busy} onClick={onDiscard}>
              {t(replyExcerpt ? "writing.reply.dismissComparison" : "writing.edit.discard")}
            </Button>
          )}
          {restore}
          {onRevert && (
            <Button icon="undo" disabled={busy} onClick={onRevert}>
              {t(comparingReversion ? "writing.edit.revertCompared" : "writing.edit.revert")}
            </Button>
          )}
          {onKeepCurrent && (
            <Button disabled={busy} onClick={onKeepCurrent}>
              {t("writing.edit.keepCurrent")}
            </Button>
          )}
          {onRewrite && !rewriting && (
            <Button
              icon="comment"
              className="mint-btn-ghost"
              disabled={busy}
              onClick={() => setRewriting(true)}
            >
              {t("writing.edit.rewrite")}
            </Button>
          )}
        </div>
        {rewriting && onRewrite && recipient && (
          <InlineMessage
            label={t("writing.edit.rewriteInstruction")}
            hint={t("writing.edit.rewriteContext", { recipient })}
            submit={t("writing.edit.sendRewrite")}
            icon="arrowUp"
            disabled={busy}
            onSubmit={async (instruction) => {
              if (await onRewrite(instruction)) setRewriting(false);
            }}
          />
        )}
        {conversation}
      </div>
    </fieldset>
  );
}

function Excerpt({ text, source }: { readonly text: string; readonly source: boolean }) {
  const t = useT();
  const dialect = useDialect();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (source || !ref.current) return;
    try {
      const template = document.createElement("template");
      template.innerHTML = renderHtml(text, dialect);
      for (const node of template.content.querySelectorAll("[src], [srcset], a[href]")) {
        node.removeAttribute("src");
        node.removeAttribute("srcset");
        node.removeAttribute("href");
      }
      ref.current.replaceChildren(template.content);
    } catch {
      ref.current.textContent = text;
    }
  }, [dialect, source, text]);

  return text === "" ? (
    <span className="text-(--mint-muted)">{t("writing.edit.empty")}</span>
  ) : source ? (
    <pre className="font-(family-name:--mint-font-code) text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
      {text}
    </pre>
  ) : (
    <div ref={ref} className="mint-document mint-link-preview wrap-anywhere" />
  );
}
