import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Button, ErrorNotice, TextArea, TextField, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import {
  loadMaterialSource,
  type MaterialSource,
  prepareRangedMaterial,
  usableMaterialText,
} from "./material-source.ts";
import { useAction } from "./useAction.ts";
import type { ImageRegion, MaterialRange, NamedMaterial } from "./writing-sender.ts";

type RangeProblem = "invalidRange" | "noPageText" | "materialTooLarge";

function rangeProblem(error: unknown): RangeProblem {
  const code = error instanceof Error ? error.message : "";
  return code === "noPageText" || code === "materialTooLarge" ? code : "invalidRange";
}

type Coordinate = keyof ImageRegion;
const coordinates = ["x", "y", "width", "height"] as const;

export function MaterialRangeEditor({
  source,
  previous,
  vision,
  onAccept,
  onRemove,
}: {
  readonly source: MaterialSource;
  readonly previous?: NamedMaterial;
  readonly vision: boolean;
  readonly onAccept: (material: NamedMaterial) => void;
  readonly onRemove: () => void;
}) {
  const t = useT();
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadMaterialSource>> | null>(null);
  const [page, setPage] = useState(
    previous?.range?.kind === "pdf" ? String(previous.range.page) : "1",
  );
  const [region, setRegion] = useState<Partial<Record<Coordinate, string | number>>>(
    previous?.range?.kind === "image" ? previous.range : {},
  );
  const fallback = source.kind === "pdf" ? "extractedText" : "caption";
  const [requestedFormat, setFormat] = useState(previous?.format ?? fallback);
  const format =
    requestedFormat === "summary" || (requestedFormat === "image" && !vision)
      ? fallback
      : requestedFormat;
  const [caption, setCaption] = useState(previous?.format === "caption" ? previous.text : "");
  const { busy, problem, setProblem, run } = useAction<RangeProblem>();
  const [unreadable, setUnreadable] = useState(false);
  const error = unreadable ? "invalidRange" : problem;
  useEffect(() => {
    let current = true;
    const reading = loadMaterialSource(source);
    void reading.then(
      (result) => {
        if (current) setLoaded(result);
      },
      () => {
        if (current) setUnreadable(true);
      },
    );
    return () => {
      current = false;
      void reading.then((result) => result.dispose()).catch(() => {});
    };
  }, [source]);

  const bitmap = loaded?.kind === "image" ? loaded.bitmap : undefined;
  const value = { x: 0, y: 0, width: bitmap?.width ?? "", height: bitmap?.height ?? "", ...region };
  const rect = {
    x: Number(value.x),
    y: Number(value.y),
    width: Number(value.width),
    height: Number(value.height),
  };
  const validRect =
    bitmap &&
    coordinates.every((key) => value[key] !== "" && Number.isInteger(rect[key])) &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.width >= 1 &&
    rect.height >= 1 &&
    rect.x + rect.width <= bitmap.width &&
    rect.y + rect.height <= bitmap.height;
  const pageNumber = Number(page);
  let range: MaterialRange | undefined;
  if (
    loaded?.kind === "pdf" &&
    Number.isInteger(pageNumber) &&
    pageNumber >= 1 &&
    pageNumber <= loaded.pdf.numPages
  ) {
    range = { kind: "pdf", page: pageNumber, pages: loaded.pdf.numPages };
  } else if (validRect) {
    range = { kind: "image", ...rect };
  }
  const canAccept = range && (format !== "caption" || usableMaterialText(caption));

  async function accept() {
    if (!loaded || !range || !canAccept) return;
    onAccept(await prepareRangedMaterial(source.file.name, loaded, range, format, caption));
  }

  return (
    <fieldset
      disabled={busy}
      className="min-w-0 space-y-2 border-t border-(--mint-line) pt-2 text-[12.5px]"
    >
      <legend className="mint-legend mint-legend-sub">
        <Icon name="file" size={14} className="shrink-0 text-(--mint-muted)" />
        {source.file.name}
      </legend>
      {!loaded && !error && <Working message="materials.reading" />}
      {loaded?.kind === "pdf" && (
        <label className="mint-label flex flex-wrap items-center gap-2">
          {t("materials.pdfPage")}
          <input
            className="mint-field w-20 font-normal tabular-nums"
            type="number"
            min={1}
            max={loaded.pdf.numPages}
            value={page}
            onChange={(event) => setPage(event.target.value)}
          />
          <span aria-hidden="true" className="mint-hint tabular-nums">
            / {loaded.pdf.numPages}
          </span>
        </label>
      )}
      {loaded?.kind === "image" && bitmap && (
        <>
          <div className="relative mx-auto w-fit max-w-full">
            <img
              className="block h-auto max-w-full rounded-(--mint-radius-s)"
              src={loaded.preview}
              alt={t("materials.sourcePreview")}
            />
            {validRect && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute border-2 border-(--mint-accent) shadow-[0_0_0_1px_var(--mint-bg),inset_0_0_0_1px_var(--mint-bg)]"
                style={{
                  left: `${(rect.x / bitmap.width) * 100}%`,
                  top: `${(rect.y / bitmap.height) * 100}%`,
                  width: `${(rect.width / bitmap.width) * 100}%`,
                  height: `${(rect.height / bitmap.height) * 100}%`,
                }}
              />
            )}
          </div>
          <div className="@container">
            <div className="grid grid-cols-2 gap-2 @sm:grid-cols-4">
              {coordinates.map((key) => (
                <TextField
                  key={key}
                  label={t(`materials.coordinate.${key}`)}
                  controlClass="w-full tabular-nums"
                  type="number"
                  min={key === "x" || key === "y" ? 0 : 1}
                  value={value[key]}
                  onChange={(number) => setRegion((previous) => ({ ...previous, [key]: number }))}
                />
              ))}
            </div>
          </div>
          {!validRect && (
            <p className="mint-notice mint-notice-warn">{t("materials.regionBounds")}</p>
          )}
        </>
      )}
      {loaded && (
        <>
          <label className="flex flex-wrap items-center gap-2">
            <span className="mint-label">{t("materials.sendAs")}</span>
            <select
              className="mint-field"
              value={format}
              onChange={(event) => {
                setFormat(event.target.value as typeof format);
                setProblem(null);
              }}
            >
              {source.kind === "pdf" && (
                <option value="extractedText">{t("materials.format.extractedText")}</option>
              )}
              <option value="caption">{t("materials.format.caption")}</option>
              <option value="image" disabled={!vision}>
                {t("materials.format.image")}
              </option>
            </select>
          </label>
          {format === "caption" && (
            <TextArea
              label={t("materials.format.caption")}
              rows={2}
              value={caption}
              onChange={setCaption}
            />
          )}
        </>
      )}
      {error && <ErrorNotice message={`materials.${error}`} />}
      <div className="flex flex-wrap gap-2">
        <Button
          icon="check"
          className="mint-btn-sm"
          disabled={!canAccept || busy}
          onClick={() => void run(accept, rangeProblem)}
        >
          {t("materials.useRange")}
        </Button>
        <Button
          className="mint-btn-ghost mint-btn-sm mint-btn-wrap max-w-full shrink"
          onClick={onRemove}
        >
          {t("materials.remove", { name: source.file.name })}
        </Button>
      </div>
    </fieldset>
  );
}
