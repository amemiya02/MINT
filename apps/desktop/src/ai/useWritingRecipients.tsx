import { type ReactNode, useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import type { AgentAccess } from "./external-agent.ts";
import { type VisionCheck, VisionControl } from "./ModelVision.tsx";
import { loadWritingRecipients, type WritingRecipient } from "./writing-recipients.ts";

/** Load available model & external-agent recipients whenever settings close. */
export function useWritingRecipients(platform: Platform, paused: boolean, access?: AgentAccess) {
  const [recipients, setRecipients] = useState<readonly WritingRecipient[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (paused) return;
    let current = true;
    setLoading(true);
    setLoadFailed(false);
    void loadWritingRecipients(platform, access).then(({ available, failed }) => {
      if (!current) return;
      setRecipients(available);
      setLoadFailed(failed);
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [platform, paused, access]);

  return { recipients, loading, loadFailed };
}

export interface RetryOption {
  readonly id: string;
  readonly label: string;
}

/** Shared connection picker + vision guard for retrying or comparing a writing task. */
export function RetryRecipientPicker({
  options,
  value,
  onChange,
  labelClassName = "mint-label grid min-w-0 gap-1",
  selectClassName = "mint-field",
  hasImages,
  selected,
  vision,
  visionAlertClassName = "mint-notice mint-notice-error",
  children,
}: {
  readonly options: readonly RetryOption[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  readonly labelClassName?: string;
  readonly selectClassName?: string;
  readonly hasImages: boolean;
  readonly selected: boolean;
  readonly vision?: VisionCheck;
  readonly visionAlertClassName?: string;
  readonly children?: ReactNode;
}) {
  const t = useT();
  return (
    <>
      <label className={labelClassName}>
        {t("writing.task.retryConnection")}
        <select
          className={selectClassName}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{t("writing.chooseRecipient")}</option>
          {options.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.label}
            </option>
          ))}
        </select>
      </label>
      {children}
      {hasImages && vision && <VisionControl check={vision} />}
      {hasImages && selected && !vision && (
        <p role="alert" className={visionAlertClassName}>
          {t("materials.visionRequired")}
        </p>
      )}
    </>
  );
}
