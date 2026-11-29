import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { Icon } from "../ui/Icon.tsx";
import { materialBytes } from "./MaterialCapacity.tsx";
import type { WritingRequest } from "./writing-sender.ts";

export const largeWritingSelection = 8_192;

export function useWritingCallLimit() {
  const [value, setValue] = useState("");
  const limit = value === "" ? undefined : Number(value);
  const invalid = limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1);
  return { value, setValue, limit, invalid };
}

export function WritingCallPlan({
  recipient,
  requests,
  limit,
  toolEndpoint,
  fixed,
  folderFileCount,
  disabled,
}: {
  readonly recipient: string;
  readonly requests: readonly Pick<
    WritingRequest,
    "selectedText" | "taskContext" | "folderDocuments"
  >[];
  readonly limit: ReturnType<typeof useWritingCallLimit>;
  readonly toolEndpoint?: string;
  readonly fixed?: boolean;
  readonly folderFileCount?: number;
  readonly disabled?: boolean;
}) {
  const t = useT();
  const bytes = requests.reduce((total, request) => total + materialBytes(request), 0);
  return (
    <fieldset disabled={disabled} className="mint-fieldset space-y-1 text-[12.5px]">
      <legend>{t("writing.calls.plan")}</legend>
      <p className="font-medium wrap-anywhere">{recipient}</p>
      {folderFileCount !== undefined && (
        <p>
          {t(folderFileCount === 1 ? "writing.calls.folderOne" : "writing.calls.folderFiles", {
            count: String(folderFileCount),
          })}
        </p>
      )}
      {(bytes > 0 || folderFileCount === undefined) && (
        <p>{t("writing.calls.material", { bytes: bytes.toLocaleString() })}</p>
      )}
      <p>
        {t(requests.length === 1 ? "writing.calls.one" : "writing.calls.planned", {
          count: String(requests.length),
        })}
      </p>
      {toolEndpoint && (
        <p className="mint-hint">{t("writing.calls.tool", { endpoint: toolEndpoint })}</p>
      )}
      {!fixed && requests.some(({ taskContext }) => !!taskContext) && (
        <p className="mint-hint">{t("writing.calls.materialFollowup")}</p>
      )}
      <label className="flex flex-wrap items-center justify-between gap-2 border-t border-(--mint-line) pt-2">
        <span className="mint-label">{t("writing.calls.limit")}</span>
        <input
          type="number"
          min={1}
          step={1}
          className="mint-field w-24 tabular-nums"
          value={limit.value}
          placeholder={t("writing.calls.unlimited")}
          aria-invalid={limit.invalid || undefined}
          onChange={(event) => limit.setValue(event.target.value)}
        />
      </label>
      {limit.invalid && (
        <p role="status" className="mint-notice mint-notice-warn">
          {t("writing.calls.invalid")}
        </p>
      )}
      {!fixed && <p className="mint-hint">{t("writing.calls.scope")}</p>}
    </fieldset>
  );
}

interface CallPause {
  readonly recipient: string;
  readonly calls: number;
  readonly completed: string;
  decide(allow: boolean): void;
}

export interface WritingCallUsage {
  readonly totalTokens: number;
  readonly reportedCalls: number;
  readonly repeatedInputTokens: number;
  readonly repeatedCalls: number;
}

export function WritingReportedUsage({ usage }: { readonly usage?: WritingCallUsage | null }) {
  const t = useT();
  if (!usage) return null;
  return (
    <p className="mint-hint">
      {t(usage.reportedCalls === 1 ? "writing.calls.usageOne" : "writing.calls.usage", {
        tokens: usage.totalTokens.toLocaleString(),
        count: String(usage.reportedCalls),
      })}
    </p>
  );
}

export function WritingRetryEstimate({ usage }: { readonly usage: WritingCallUsage | null }) {
  const t = useT();
  if (!usage?.repeatedCalls) return null;
  return (
    <p className="mint-hint">
      {t(
        usage.repeatedCalls === 1
          ? "writing.calls.retryEstimateOne"
          : "writing.calls.retryEstimate",
        {
          tokens: usage.repeatedInputTokens.toLocaleString(),
          count: String(usage.repeatedCalls),
        },
      )}
    </p>
  );
}

export function useWritingCallBudget() {
  const [paused, setPaused] = useState<CallPause | null>(null);
  return {
    paused,
    start(
      limit: number | undefined,
      signal: AbortSignal | undefined,
      onPause?: (completed: string) => void,
      onResume?: (completed: string) => void,
    ) {
      let calls = 0;
      return async (recipient: string, completed: string) => {
        signal?.throwIfAborted();
        if (limit !== undefined && calls >= limit) {
          const allowed = await new Promise<boolean>((resolve) => {
            const decide = (allow: boolean) => {
              signal?.removeEventListener("abort", abort);
              resolve(allow);
            };
            const abort = () => decide(false);
            signal?.addEventListener("abort", abort, { once: true });
            setPaused({ recipient, calls, completed, decide });
            onPause?.(completed);
          });
          setPaused(null);
          signal?.throwIfAborted();
          if (!allowed) throw "callLimit";
          limit++;
          onResume?.(completed);
        }
        calls++;
      };
    },
  };
}

export function WritingCallPause({
  pause,
  usage,
}: {
  readonly pause: CallPause;
  readonly usage?: WritingCallUsage | null;
}) {
  const t = useT();
  return (
    <fieldset className="mint-card space-y-1.5 text-[12.5px]">
      <legend className="mint-legend">
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-(--mint-notice-bg) text-(--mint-notice-fg)">
          <Icon name="alert" size={13} />
        </span>
        {t("writing.calls.paused")}
      </legend>
      <p role="status" className="text-[13px] font-medium">
        {t("writing.calls.used", { count: String(pause.calls) })}
      </p>
      <WritingReportedUsage usage={usage} />
      <p className="wrap-anywhere">{t("writing.calls.next", { recipient: pause.recipient })}</p>
      {pause.completed && <pre className="mint-pre mint-scroll max-h-40">{pause.completed}</pre>}
      <div className="flex flex-wrap gap-2 pt-1.5">
        <button
          type="button"
          className="mint-btn mint-btn-primary"
          onClick={() => pause.decide(true)}
        >
          {t("writing.calls.allow")}
        </button>
        <button type="button" className="mint-btn" onClick={() => pause.decide(false)}>
          {t("writing.calls.finish")}
        </button>
      </div>
    </fieldset>
  );
}
