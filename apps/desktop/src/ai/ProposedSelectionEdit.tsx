import { renderHtml } from "@mint/markdown";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { useDialect } from "../settings/useDialect.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";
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
  const [instruction, setInstruction] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const proposal = useRef<HTMLFieldSetElement>(null);
  const restoring = useRef(false);
  useEffect(() => {
    if (rewriting) input.current?.focus();
  }, [rewriting]);
  useEffect(() => {
    if (status !== "preview" || !restoring.current) return;
    restoring.current = false;
    proposal.current?.focus({ preventScroll: true });
  }, [status]);

  const restore = onRestore && (
    <button
      type="button"
      className="mint-btn"
      disabled={busy}
      onClick={() => {
        restoring.current = !review;
        onRestore();
      }}
    >
      <Icon name="undo" size={14} />
      {t("writing.review.restore")}
    </button>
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
            <button
              type="button"
              className="mint-btn mint-btn-accept"
              disabled={busy || applyDisabled}
              onClick={onApply}
            >
              <Icon name="check" size={14} />
              {t(current === undefined ? "writing.edit.apply" : "writing.edit.applyCompared")}
            </button>
          )}
          {onDiscard && (
            <button
              type="button"
              className="mint-btn mint-btn-danger"
              disabled={busy}
              onClick={onDiscard}
            >
              <Icon name="close" size={14} />
              {t(replyExcerpt ? "writing.reply.dismissComparison" : "writing.edit.discard")}
            </button>
          )}
          {restore}
          {onRevert && (
            <button type="button" className="mint-btn" disabled={busy} onClick={onRevert}>
              <Icon name="undo" size={14} />
              {t(comparingReversion ? "writing.edit.revertCompared" : "writing.edit.revert")}
            </button>
          )}
          {onKeepCurrent && (
            <button type="button" className="mint-btn" disabled={busy} onClick={onKeepCurrent}>
              {t("writing.edit.keepCurrent")}
            </button>
          )}
          {onRewrite && !rewriting && (
            <button
              type="button"
              className="mint-btn mint-btn-ghost"
              disabled={busy}
              onClick={() => setRewriting(true)}
            >
              <Icon name="comment" size={14} />
              {t("writing.edit.rewrite")}
            </button>
          )}
        </div>
        {rewriting && onRewrite && recipient && (
          <form
            className="mint-composer"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!instruction.trim() || busy) return;
              if (await onRewrite(instruction.trim())) {
                setRewriting(false);
                setInstruction("");
              }
            }}
          >
            <label className="block">
              <span className="mint-label block px-3 pt-2">
                {t("writing.edit.rewriteInstruction")}
              </span>
              <input
                ref={input}
                className="mint-composer-input min-h-0 pt-1"
                value={instruction}
                disabled={busy}
                onChange={(event) => setInstruction(event.target.value)}
              />
            </label>
            <div className="mint-composer-bar">
              <p className="mint-hint min-w-0 flex-1">
                {t("writing.edit.rewriteContext", { recipient })}
              </p>
              <button
                type="submit"
                className="mint-btn mint-btn-primary mint-btn-sm"
                disabled={busy || !instruction.trim()}
              >
                <Icon name="arrowUp" size={13} />
                {t("writing.edit.sendRewrite")}
              </button>
            </div>
          </form>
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
