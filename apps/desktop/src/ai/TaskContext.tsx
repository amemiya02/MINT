import { type ClipboardEvent, type DragEvent, useMemo, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";
import { MaterialRangeEditor } from "./MaterialRangeEditor.tsx";
import { type VisionCheck, VisionControl } from "./ModelVision.tsx";
import { materialLabel } from "./material-display.ts";
import {
  type MaterialSource,
  rangedSource,
  readMaterialText,
  sourceLines,
  usableMaterialText,
} from "./material-source.ts";
import { hasTaskImages, type NamedMaterial } from "./writing-sender.ts";
import { ZoteroMaterialPicker } from "./ZoteroMaterialPicker.tsx";

// A translucent well, so a preview reads the same on a tinted panel and on a white card.
const previewClass = "mint-pre mint-scroll max-h-28";
const term = "max-w-28 text-(--mint-muted)";
const rowAction = "mint-icon-btn size-6";

export interface MaterialEntry {
  readonly id: string | number;
  readonly material: NamedMaterial;
  readonly revision?: number;
  readonly tool?: "zotero";
}

interface RangeEntry {
  readonly id: number;
  readonly source: MaterialSource;
  readonly selected?: Omit<MaterialEntry, "id">;
  readonly editing: boolean;
}

export function useNamedMaterials() {
  const [entries, setEntries] = useState<readonly MaterialEntry[]>([]);
  const [ranges, setRanges] = useState<readonly RangeEntry[]>([]);
  const nextId = useRef(0);
  const generation = useRef(0);
  const [loading, setLoading] = useState(0);
  const [error, setError] = useState(false);
  const confirmed = useMemo(
    () =>
      [
        ...entries,
        ...ranges.flatMap(({ id, editing, selected }) =>
          !editing && selected ? [{ id, ...selected }] : [],
        ),
      ].sort((first, second) => Number(first.id) - Number(second.id)),
    [entries, ranges],
  );
  const materials = confirmed.map(({ material }) => material);
  const pending = ranges.filter(({ editing }) => editing);

  return {
    entries: confirmed,
    pending,
    hasRanges: ranges.length > 0,
    hasImages: hasTaskImages({ materials }),
    loading: loading > 0,
    unconfirmed: pending.length > 0,
    error,
    isRange(id: MaterialEntry["id"]) {
      return ranges.some((range) => range.id === id);
    },
    edit(id: MaterialEntry["id"]) {
      setRanges((previous) =>
        previous.map((range) => (range.id === id ? { ...range, editing: true } : range)),
      );
    },
    accept(id: number, material: NamedMaterial) {
      const selected = { material, revision: nextId.current++ };
      setRanges((previous) =>
        previous.map((range) => (range.id === id ? { ...range, editing: false, selected } : range)),
      );
    },
    clear() {
      generation.current++;
      setError(false);
      setEntries([]);
      setRanges([]);
    },
    remove(id: MaterialEntry["id"]) {
      setEntries((previous) => previous.filter((entry) => entry.id !== id));
      setRanges((previous) => previous.filter((entry) => entry.id !== id));
    },
    paste(name: string, text: string, tool?: MaterialEntry["tool"]) {
      const valid = usableMaterialText(text);
      if (valid) {
        const entry = { id: nextId.current++, material: { name, text }, tool };
        setEntries((previous) => [...previous, entry]);
      }
      setError(!valid);
      return valid;
    },
    async read(pick: () => Promise<readonly File[]>) {
      const started = generation.current;
      setLoading((count) => count + 1);
      setError(false);
      try {
        const files = (await pick()).map((file) => ({ id: nextId.current++, file }));
        const parsed = await Promise.allSettled(
          files.map(async ({ id, file }): Promise<MaterialEntry | RangeEntry> => {
            const source = rangedSource(file);
            if (source && file.size <= 32 * 1024 * 1024) return { id, source, editing: true };
            if (source) throw new Error("invalidMaterial");
            return { id, material: { name: file.name, text: await readMaterialText(file) } };
          }),
        );
        if (generation.current !== started) return;
        const added: MaterialEntry[] = [];
        const sources: RangeEntry[] = [];
        for (const result of parsed) {
          if (result.status === "rejected") setError(true);
          else if ("source" in result.value) sources.push(result.value);
          else added.push(result.value);
        }
        if (added.length) setEntries((previous) => [...previous, ...added]);
        if (sources.length) setRanges((previous) => [...previous, ...sources]);
      } catch {
        if (generation.current === started) setError(true);
      } finally {
        setLoading((count) => count - 1);
      }
    },
  };
}

export function MaterialPreview({ material }: { readonly material: NamedMaterial }) {
  const t = useT();
  return material.image ? (
    <img
      className="max-h-36 max-w-full rounded-(--mint-radius-s) object-contain"
      src={material.image}
      alt={materialLabel(material, t)}
    />
  ) : (
    <pre className={previewClass}>{material.text}</pre>
  );
}

export function TaskContextChecklist({
  platform,
  named,
  recipient,
  vision,
  selection,
  draft,
  emptyDraft,
  includeDraft,
  handlingFull = true,
  folder,
  searchEnabled = false,
  onSearchChange,
}: {
  readonly platform: Platform;
  readonly named: ReturnType<typeof useNamedMaterials>;
  readonly recipient?: string;
  readonly vision?: VisionCheck;
  readonly selection?: string;
  readonly draft?: NamedMaterial;
  readonly emptyDraft?: boolean;
  readonly includeDraft?: (checked: boolean) => void;
  readonly handlingFull?: boolean;
  readonly folder?: string | null;
  readonly searchEnabled?: boolean;
  readonly onSearchChange?: (checked: boolean) => void;
}) {
  const t = useT();
  return (
    <fieldset className="mint-fieldset space-y-2 text-[12.5px]" {...materialDropHandlers(named)}>
      <legend>{t(handlingFull ? "writing.context" : "materials.capacity.sources")}</legend>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 wrap-anywhere">
        <div className="contents">
          <dt className={term}>{t("writing.recipient")}</dt>
          <dd>{recipient ?? t("writing.chooseRecipient")}</dd>
        </div>
        <div className="contents">
          <dt className={term}>{t("writing.scope.selection")}</dt>
          <dd>
            {selection === undefined ? (
              t("materials.noSelection")
            ) : (
              <pre className={previewClass}>{selection}</pre>
            )}
          </dd>
        </div>
        <div className="contents">
          <dt className={term}>{t("materials.currentDraft")}</dt>
          <dd>
            {includeDraft && (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mint-check mt-0.5"
                  checked={!!draft}
                  onChange={(event) => includeDraft(event.target.checked)}
                />
                {t(handlingFull ? "materials.includeDraft" : "materials.capacity.includeDraft")}
              </label>
            )}
            {draft ? (
              <>
                <span>{draft.name}</span>{" "}
                <span className="text-(--mint-muted)">
                  {t("materials.capacity.lineCount", {
                    count: String(sourceLines(draft.text).length),
                  })}
                </span>
                <pre className={`${previewClass} mt-1`}>{draft.text}</pre>
              </>
            ) : !includeDraft ? (
              t(emptyDraft ? "materials.emptyDraft" : "materials.excluded")
            ) : null}
          </dd>
        </div>
      </dl>
      {named.entries.length > 0 && (
        <ul className="space-y-0.5 border-t border-(--mint-line) pt-2">
          {named.entries.map(({ id, material, tool }) => (
            <li key={id} className="flex items-start gap-1.5">
              <Icon name="file" size={14} className="mt-[5px] shrink-0 text-(--mint-muted)" />
              <details
                className="mint-disclosure min-w-0 flex-1"
                open={tool === "zotero" || undefined}
              >
                <summary className="text-(--mint-fg) wrap-anywhere">
                  {materialLabel(material, t)}
                </summary>
                {!material.image && (
                  <p className="mint-hint">
                    {t("materials.capacity.lineCount", {
                      count: String(sourceLines(material.text).length),
                    })}
                  </p>
                )}
                <MaterialPreview material={material} />
              </details>
              <div className="flex shrink-0 gap-0.5">
                {named.isRange(id) && (
                  <button type="button" className={rowAction} onClick={() => named.edit(id)}>
                    <Icon name="pen" size={14} />
                    <span className="sr-only">{t("materials.edit", { name: material.name })}</span>
                  </button>
                )}
                <button type="button" className={rowAction} onClick={() => named.remove(id)}>
                  <Icon name="close" size={14} />
                  <span className="sr-only">{t("materials.remove", { name: material.name })}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <MaterialPicker platform={platform} named={named} vision={vision} />
      {folder && onSearchChange && (
        <div className="border-t border-(--mint-line) pt-2 wrap-anywhere">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mint-check mt-0.5"
              checked={searchEnabled}
              onChange={(event) => onSearchChange(event.target.checked)}
            />
            {t("materials.allowSearch")}
          </label>
          <p className="mint-hint ps-[23px]">{folder}</p>
        </div>
      )}
    </fieldset>
  );
}

export function materialDropHandlers(named: ReturnType<typeof useNamedMaterials>) {
  return {
    onDragOver(event: DragEvent<HTMLElement>) {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    },
    onDrop(event: DragEvent<HTMLElement>) {
      const files = Array.from(event.dataTransfer.files);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.currentTarget.matches(":disabled")) void named.read(async () => files);
    },
    onPaste(event: ClipboardEvent<HTMLElement>) {
      const files = Array.from(event.clipboardData.files);
      if (!files.length || event.currentTarget.matches(":disabled")) return;
      event.preventDefault();
      event.stopPropagation();
      void named.read(async () => files);
    },
  };
}

export function MaterialPicker({
  platform,
  named,
  vision,
}: {
  readonly platform: Platform;
  readonly named: ReturnType<typeof useNamedMaterials>;
  readonly vision?: VisionCheck;
}) {
  const t = useT();
  const [pasted, setPasted] = useState("");
  return (
    <>
      {named.entries.some(({ tool }) => tool === "zotero") && (
        <dl className="flex flex-wrap gap-x-3">
          <dt className="text-(--mint-muted)">{t("materials.tools")}</dt>
          <dd>{t("materials.zotero.tool")}</dd>
        </dl>
      )}
      <ZoteroMaterialPicker
        platform={platform}
        add={(name, text) => named.paste(name, text, "zotero")}
      />
      <details className="mint-disclosure space-y-2">
        <summary>{t("materials.add")}</summary>
        <p className="mint-hint">{t("materials.dropHint")}</p>
        <button
          type="button"
          className="mint-btn mint-btn-sm"
          onClick={() =>
            void named.read(async () => {
              const file = await platform.pickFile(
                ".md,.markdown,.txt,.csv,.tsv,.json,text/*,.pdf,application/pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif",
              );
              return file ? [file] : [];
            })
          }
        >
          <Icon name="file" size={14} />
          {t("materials.chooseFile")}
        </button>
        <label className="grid gap-1">
          <span className="mint-label">{t("materials.pasted")}</span>
          <textarea
            className="mint-field w-full"
            rows={2}
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="mint-btn mint-btn-sm"
          disabled={!pasted.trim()}
          onClick={() => {
            if (named.paste(t("materials.pastedName"), pasted)) setPasted("");
          }}
        >
          <Icon name="plus" size={14} />
          {t("materials.addPasted")}
        </button>
      </details>
      {named.hasRanges && vision && <VisionControl check={vision} />}
      {named.hasImages && vision?.verified !== true && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("materials.visionRequired")}
        </p>
      )}
      {named.pending.map(({ id, source, selected }) => (
        <MaterialRangeEditor
          key={id}
          source={source}
          previous={selected?.material}
          vision={vision?.verified === true}
          onAccept={(material) => named.accept(id, material)}
          onRemove={() => named.remove(id)}
        />
      ))}
      {named.loading && (
        <p role="status">
          <span className="mint-working">{t("materials.reading")}</span>
        </p>
      )}
      {named.error && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("materials.invalid")}
        </p>
      )}
    </>
  );
}
