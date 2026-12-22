import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { documentExtensions, relativePath } from "../paths.ts";
import { usePlatform } from "../platform/context.ts";
import { Button, ErrorNotice, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { MaterialPreview } from "./MaterialDisclosureList.tsx";
import type { VisionCheck } from "./ModelVision.tsx";
import { materialLabel } from "./material-display.ts";
import { materialBytes } from "./material-size.ts";
import type { MaterialQuestion } from "./session/writing-run.ts";
import {
  type MaterialEntry,
  MaterialPicker,
  materialDropHandlers,
  useNamedMaterials,
} from "./TaskContext.tsx";

export function MaterialRequestNotice({
  pending,
  vision,
}: {
  readonly pending: MaterialQuestion;
  readonly vision?: VisionCheck;
}) {
  const t = useT();
  const platform = usePlatform();
  const named = useNamedMaterials();
  const [matches, setMatches] = useState<readonly MaterialEntry[]>([]);
  const [selected, setSelected] = useState<MaterialEntry["id"] | null>(null);
  const [status, setStatus] = useState<"searching" | "done" | "failed">("searching");
  const { name, purpose, query, folder, recipient, remainingBytes } = pending;

  useEffect(() => {
    if (!folder || !query) return;
    const maxMatches = 20;
    let current = true;
    let cancel: (() => void) | undefined;
    let count = 0;
    void platform
      .searchFolder(
        folder,
        { pattern: query, caseSensitive: false, wholeWord: false, regexp: false },
        documentExtensions,
        {
          onFile(file) {
            if (!current || count >= maxMatches) return;
            const additions = file.lines
              .filter(({ text, offset }) => offset === undefined && text.length <= 4000)
              .slice(0, maxMatches - count)
              .map(({ line, text }) => ({
                id: JSON.stringify([file.path, line]),
                material: {
                  name: t("materials.folderExcerpt", {
                    file: relativePath(folder, file.path),
                    line: String(line),
                  }),
                  text,
                  sourceFile: { path: file.path, line },
                },
              }));
            count += additions.length;
            if (additions.length) setMatches((previous) => [...previous, ...additions]);
            if (count === maxMatches) {
              setStatus("done");
              cancel?.();
            }
          },
          onDone() {
            if (current) setStatus("done");
          },
        },
      )
      .then(
        (stop) => {
          if (current && count < maxMatches) cancel = stop;
          else stop();
        },
        () => {
          if (current) setStatus("failed");
        },
      );
    return () => {
      current = false;
      cancel?.();
    };
  }, [platform, folder, query, t]);

  const candidates = [...matches, ...named.entries];
  const approved = candidates.find(({ id }) => id === selected)?.material;
  const exceedsLimit =
    !!approved &&
    remainingBytes !== undefined &&
    materialBytes({ taskContext: { materials: [approved] } }) > remainingBytes;
  return (
    <fieldset
      aria-label={t("materials.requested")}
      className="mint-card space-y-2 text-[12.5px]"
      {...materialDropHandlers(named)}
    >
      <legend className="mint-legend">
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-(--mint-notice-bg) text-(--mint-notice-fg)">
          <Icon name="alert" size={13} />
        </span>
        {t("materials.requested")}
      </legend>
      <p className="mint-hint wrap-anywhere">{recipient}</p>
      <p className="text-[13px] font-medium wrap-anywhere">{name}</p>
      <p role="status" className="whitespace-pre-wrap wrap-anywhere">
        {purpose}
      </p>
      {folder && query && (
        <div className="space-y-1 border-t border-(--mint-line) pt-2 wrap-anywhere">
          <p className="mint-hint">{t("materials.searchingFolderFor", { folder, query })}</p>
          {status === "searching" && <Working message="materials.searching" />}
          {status === "failed" && <ErrorNotice message="materials.searchFailed" />}
          {status === "done" && !matches.length && (
            <p className="mint-hint">{t("materials.noExcerpts")}</p>
          )}
        </div>
      )}
      {candidates.length > 0 && (
        <ul className="mint-scroll max-h-40 space-y-0.5 overflow-auto">
          {candidates.map((entry) => (
            <li key={entry.id}>
              <label className="flex items-start gap-2 rounded-(--mint-radius-s) px-2 py-1.5 hover:bg-(--mint-hover) has-checked:bg-(--mint-accent-soft)">
                <input
                  type="radio"
                  className="mint-check mt-0.5"
                  aria-label={materialLabel(entry.material, t)}
                  checked={selected === entry.id}
                  onChange={() => setSelected(entry.id)}
                />
                <span className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                  <span className="block font-medium">{materialLabel(entry.material, t)}</span>
                  <MaterialPreview material={entry.material} />
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <MaterialPicker named={named} vision={vision} />
      {exceedsLimit && (
        <p role="status" className="mint-notice mint-notice-warn">
          {t("materials.capacity.approvalTooLarge", { bytes: String(remainingBytes) })}
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          className="mint-btn-primary"
          disabled={
            !approved ||
            named.loading ||
            named.unconfirmed ||
            exceedsLimit ||
            (!!approved.image && !vision?.verified)
          }
          onClick={() => {
            if (approved && !exceedsLimit && (!approved.image || vision?.verified))
              pending.decide({ name, purpose, outcome: "allowed", material: approved });
          }}
        >
          {t("materials.allowOnce")}
        </Button>
        <Button onClick={() => pending.decide({ name, purpose, outcome: "skipped" })}>
          {t("materials.skip")}
        </Button>
      </div>
    </fieldset>
  );
}
