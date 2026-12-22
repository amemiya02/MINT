import { type ClipboardEvent, type DragEvent, useMemo, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { rawLines } from "../tabs/line-diff.ts";
import { Button, Checkbox, ErrorNotice, TextArea, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { MaterialPreview, materialTextClass } from "./MaterialDisclosureList.tsx";
import { MaterialRangeEditor } from "./MaterialRangeEditor.tsx";
import { type VisionCheck, VisionControl } from "./ModelVision.tsx";
import { materialLabel } from "./material-display.ts";
import {
  type MaterialSource,
  rangedSource,
  readMaterialText,
  usableMaterialText,
} from "./material-source.ts";
import { hasTaskImages, type NamedMaterial } from "./writing-sender.ts";
import { ZoteroMaterialPicker } from "./ZoteroMaterialPicker.tsx";

const term = "max-w-28 text-(--mint-muted)";
const rowAction = "mint-icon-btn size-6";

export interface MaterialEntry {
  readonly id: string | number;
  readonly material: NamedMaterial;
  /** A new one for each part the author chooses of the same source. */
  readonly revision?: number;
  /** The file of which a part is sent. */
  readonly source?: MaterialSource;
  readonly tool?: "zotero";
}

interface MaterialItem extends Omit<MaterialEntry, "id" | "material"> {
  readonly id: number;
  readonly material?: NamedMaterial;
  /** The author is choosing which part to send. */
  readonly editing?: boolean;
  /** It went with a message, so it belongs to that task. */
  readonly sent?: boolean;
}

export function useNamedMaterials() {
  const [items, setItems] = useState<readonly MaterialItem[]>([]);
  const nextId = useRef(0);
  const generation = useRef(0);
  const [loading, setLoading] = useState(0);
  const [error, setError] = useState(false);
  const entries = useMemo(
    () =>
      items.flatMap(({ material, editing, ...item }): MaterialEntry[] =>
        material && !editing ? [{ ...item, material }] : [],
      ),
    [items],
  );
  const pending = items.filter(({ editing }) => editing);

  function add(added: readonly MaterialItem[]) {
    // Files are read at their own pace, but stay in the order they were chosen in.
    setItems((previous) => [...previous, ...added].sort((first, second) => first.id - second.id));
  }
  function update(id: MaterialEntry["id"], change: Partial<MaterialItem>) {
    setItems((previous) =>
      previous.map((item) => (item.id === id ? { ...item, ...change } : item)),
    );
  }

  return {
    entries,
    pending,
    hasRanges: items.some(({ source }) => source),
    hasImages: hasTaskImages({ materials: entries.map(({ material }) => material) }),
    loading: loading > 0,
    unconfirmed: pending.length > 0,
    error,
    edit: (id: MaterialEntry["id"]) => update(id, { editing: true }),
    accept: (id: number, material: NamedMaterial) =>
      update(id, { material, editing: false, revision: nextId.current++ }),
    clear() {
      generation.current++;
      setError(false);
      setItems([]);
    },
    markSent: () => setItems((previous) => previous.map((item) => ({ ...item, sent: true }))),
    clearSent: () => setItems((previous) => previous.filter(({ sent }) => !sent)),
    remove(id: MaterialEntry["id"]) {
      setItems((previous) => previous.filter((item) => item.id !== id));
    },
    paste(name: string, text: string, tool?: MaterialEntry["tool"]) {
      const valid = usableMaterialText(text);
      if (valid) add([{ id: nextId.current++, material: { name, text }, tool }]);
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
          files.map(async ({ id, file }): Promise<MaterialItem> => {
            const source = rangedSource(file);
            if (source && file.size > 32 * 1024 * 1024) throw new Error("invalidMaterial");
            if (source) return { id, source, editing: true };
            return { id, material: { name: file.name, text: await readMaterialText(file) } };
          }),
        );
        if (generation.current !== started) return;
        const added = parsed.flatMap((item) => (item.status === "fulfilled" ? [item.value] : []));
        setError(added.length < parsed.length);
        add(added);
      } catch {
        if (generation.current === started) setError(true);
      } finally {
        setLoading((count) => count - 1);
      }
    },
  };
}

/** Everything a message will carry, by name, with each text one click away. */
export function TaskContextChecklist({
  named,
  recipient,
  selection,
  draft,
  emptyDraft,
  includeDraft,
  handlingFull = true,
  folder,
  searchEnabled = false,
  onSearchChange,
}: {
  readonly named: ReturnType<typeof useNamedMaterials>;
  readonly recipient?: string;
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
              <pre className={materialTextClass}>{selection}</pre>
            )}
          </dd>
        </div>
        <div className="contents">
          <dt className={term}>{t("materials.currentDraft")}</dt>
          <dd>
            {includeDraft && (
              <Checkbox
                checked={!!draft}
                onChange={includeDraft}
                label={t(
                  handlingFull ? "materials.includeDraft" : "materials.capacity.includeDraft",
                )}
              />
            )}
            {draft ? (
              <>
                <span>{draft.name}</span>{" "}
                <span className="text-(--mint-muted)">
                  {t("materials.capacity.lineCount", {
                    count: String(rawLines(draft.text).length),
                  })}
                </span>
                <pre className={`${materialTextClass} mt-1`}>{draft.text}</pre>
              </>
            ) : !includeDraft ? (
              t(emptyDraft ? "materials.emptyDraft" : "materials.excluded")
            ) : null}
          </dd>
        </div>
      </dl>
      {named.entries.length > 0 && (
        <ul className="space-y-0.5 border-t border-(--mint-line) pt-2">
          {named.entries.map(({ id, material, source, tool }) => (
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
                      count: String(rawLines(material.text).length),
                    })}
                  </p>
                )}
                <MaterialPreview material={material} />
              </details>
              <div className="flex shrink-0 gap-0.5">
                {source && (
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
      {folder && onSearchChange && (
        <div className="border-t border-(--mint-line) pt-2 wrap-anywhere">
          <Checkbox
            checked={searchEnabled}
            onChange={onSearchChange}
            label={t("materials.allowSearch")}
          />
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
  named,
  vision,
}: {
  readonly named: ReturnType<typeof useNamedMaterials>;
  readonly vision?: VisionCheck;
}) {
  const t = useT();
  const platform = usePlatform();
  const [pasted, setPasted] = useState("");
  return (
    <div className="space-y-2 text-[12.5px]">
      {named.entries.some(({ tool }) => tool === "zotero") && (
        <dl className="flex flex-wrap gap-x-3">
          <dt className="text-(--mint-muted)">{t("materials.tools")}</dt>
          <dd>{t("materials.zotero.tool")}</dd>
        </dl>
      )}
      {/* Side by side while both are closed. */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <ZoteroMaterialPicker add={(name, text) => named.paste(name, text, "zotero")} />
        <details className="mint-disclosure open:basis-full open:space-y-2">
          <summary>{t("materials.add")}</summary>
          <p className="mint-hint">{t("materials.dropHint")}</p>
          <Button
            icon="file"
            className="mint-btn-sm"
            onClick={() =>
              void named.read(async () => {
                const file = await platform.pickFile(
                  ".md,.markdown,.txt,.csv,.tsv,.json,text/*,.pdf,application/pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif",
                );
                return file ? [file] : [];
              })
            }
          >
            {t("materials.chooseFile")}
          </Button>
          <TextArea label={t("materials.pasted")} rows={2} value={pasted} onChange={setPasted} />
          <Button
            icon="plus"
            className="mint-btn-sm"
            disabled={!pasted.trim()}
            onClick={() => {
              if (named.paste(t("materials.pastedName"), pasted)) setPasted("");
            }}
          >
            {t("materials.addPasted")}
          </Button>
        </details>
      </div>
      {named.hasRanges && vision && <VisionControl check={vision} />}
      {named.hasImages && vision?.verified !== true && (
        <ErrorNotice message="materials.visionRequired" />
      )}
      {named.pending.map(
        ({ id, source, material }) =>
          source && (
            <MaterialRangeEditor
              key={id}
              source={source}
              previous={material}
              vision={vision?.verified === true}
              onAccept={(material) => named.accept(id, material)}
              onRemove={() => named.remove(id)}
            />
          ),
      )}
      {named.loading && <Working message="materials.reading" />}
      {named.error && <ErrorNotice message="materials.invalid" />}
    </div>
  );
}
