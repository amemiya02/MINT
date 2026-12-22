import { markdownHeadings } from "@mint/markdown";
import { useMemo, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { rawLines } from "../tabs/line-diff.ts";
import { ErrorNotice, Select, TextArea, TextField } from "../ui/controls.tsx";
import { Disclosure } from "./Disclosure.tsx";
import { MaterialDisclosureList } from "./MaterialDisclosureList.tsx";
import { materialLabel } from "./material-display.ts";
import { byteLength, materialBytes } from "./material-size.ts";
import type { MaterialEntry } from "./TaskContext.tsx";
import { type NamedMaterial, requestMaterials, type TaskContext } from "./writing-sender.ts";

interface LineRange {
  readonly first: string;
  readonly last: string;
}

type MaterialHandling = "full" | "excerpt" | "batch" | "summary";

export interface MaterialPlan {
  readonly method: MaterialHandling;
  readonly limit?: number;
  readonly selectedText?: string;
  readonly contexts: readonly (TaskContext | undefined)[];
}

const initialRange: LineRange = { first: "1", last: "" };
const maxBatches = 100;

function passageLabel(
  t: ReturnType<typeof useT>,
  name: string,
  headings: ReturnType<typeof markdownHeadings>,
  first: number,
  last: number,
  location = t("materials.capacity.lines", { first: String(first), last: String(last) }),
) {
  const preceding = headings.findLast(({ line }) => line <= first);
  const sections = headings.filter(({ line }) => line > first && line <= last);
  return [name, location, preceding?.text, ...sections.map(({ text }) => text)]
    .filter(Boolean)
    .join(" · ");
}

function batchSource(t: ReturnType<typeof useT>, material: NamedMaterial, room: number) {
  const { name, text, image } = material;
  if (image) return image.length <= room ? [material] : undefined;
  const batches: NamedMaterial[] = [];
  const headings = markdownHeadings(text);
  let first = 1;
  let current: string[] = [];
  let bytes = 0;

  function flush(last: number) {
    if (!current.length) return;
    batches.push({
      ...material,
      name: passageLabel(t, name, headings, first, last),
      text: current.join(""),
    });
    current = [];
    bytes = 0;
  }

  const lines = rawLines(text);
  for (const [index, line] of lines.entries()) {
    const size = byteLength(line);
    if (bytes + size > room) flush(index);
    if (batches.length >= maxBatches) return;
    if (size <= room) {
      if (!current.length) first = index + 1;
      current.push(line);
      bytes += size;
      continue;
    }

    // A long line still has an exact range. Keep each Unicode scalar and CRLF intact.
    let segment: string[] = [];
    let start = 1;
    let end = 0;
    const addSegment = () => {
      const location = t("materials.capacity.columns", {
        line: String(index + 1),
        first: String(start),
        last: String(end),
      });
      batches.push({
        ...material,
        name: passageLabel(t, name, headings, index + 1, index + 1, location),
        text: segment.join(""),
      });
      start = end + 1;
      segment = [];
      bytes = 0;
    };
    for (const match of line.matchAll(/\r\n|[\s\S]/gu)) {
      const character = match[0];
      const size = byteLength(character);
      if (size > room || batches.length >= maxBatches) return;
      if (bytes + size > room) addSegment();
      segment.push(character);
      bytes += size;
      end++;
    }
    addSegment();
  }
  flush(lines.length);
  return batches.length <= maxBatches ? batches : undefined;
}

export function useMaterialCapacity({
  recipient,
  selectedText,
  draft,
  entries,
  folderSearch,
  editing = false,
  wholeDraftEdit = false,
}: {
  readonly recipient?: string;
  readonly selectedText?: string;
  readonly draft?: NamedMaterial;
  readonly entries: readonly MaterialEntry[];
  readonly folderSearch: boolean;
  readonly editing?: boolean;
  readonly wholeDraftEdit?: boolean;
}) {
  const t = useT();
  const [chosenMethod, setMethod] = useState<MaterialHandling>("full");
  const [limitInput, setLimit] = useState("");
  const [ranges, setRanges] = useState<ReadonlyMap<MaterialEntry["id"], LineRange>>(new Map());
  const [summaries, setSummaries] = useState<ReadonlyMap<MaterialEntry["id"], string>>(new Map());
  const [rejected, setRejected] = useState<ReadonlySet<string>>(new Set());
  const draftName = draft?.name;
  const draftText = draft?.text;
  const selectionName = t("writing.scope.selection");
  const currentDraft = useMemo(
    () =>
      draftName !== undefined && draftText !== undefined
        ? { name: draftName, text: draftText }
        : undefined,
    [draftName, draftText],
  );
  const sources = useMemo<readonly MaterialEntry[]>(
    () =>
      [
        ...(!editing && selectedText
          ? [{ id: "selection", material: { name: selectionName, text: selectedText } }]
          : []),
        ...(!wholeDraftEdit && currentDraft
          ? [{ id: "currentDraft", material: currentDraft }]
          : []),
        ...entries,
      ].filter(({ material }) => material.text.length > 0 || !!material.image),
    [editing, selectedText, currentDraft, entries, selectionName, wholeDraftEdit],
  );
  const textSources = sources.filter(({ material }) => !material.image);
  const canChooseTextHandling = textSources.length > 0;
  const method =
    (chosenMethod === "batch" && sources.length) || canChooseTextHandling ? chosenMethod : "full";
  const hasMaterial = sources.length > 0 || selectedText !== undefined || wholeDraftEdit;
  const limit = (hasMaterial || folderSearch) && limitInput ? Number(limitInput) : undefined;
  const invalidLimit = limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1);
  const exceeded = !!recipient && rejected.has(recipient);
  const outgoingSelection = method === "full" || editing ? selectedText : undefined;

  const contexts = useMemo((): MaterialPlan["contexts"] | undefined => {
    if (invalidLimit) return;
    const search = folderSearch ? (true as const) : undefined;
    if (method === "full") {
      const materials = entries.length ? entries.map(({ material }) => material) : undefined;
      return [
        currentDraft || materials || search
          ? { currentDraft, materials, folderSearch: search }
          : undefined,
      ];
    }

    if (method === "batch") {
      if (limit === undefined || editing) return;
      const batches: TaskContext[] = [];
      for (const { material } of sources) {
        const parts = batchSource(t, material, limit);
        if (!parts || batches.length + parts.length > maxBatches) return;
        for (const part of parts) batches.push({ materials: [part], folderSearch: search });
      }
      return batches.length ? batches : undefined;
    }

    const materials: NamedMaterial[] = [];
    for (const { id, revision, material } of sources) {
      if (material.image) {
        materials.push(material);
        continue;
      }
      const lines = rawLines(material.text);
      if (method === "summary") {
        const summary = summaries.get(revision ?? id);
        if (!summary?.trim()) return;
        const location = t("materials.capacity.summaryOf", { count: String(lines.length) });
        materials.push({
          ...material,
          ...(material.range ? { format: "summary" } : {}),
          name: passageLabel(
            t,
            material.name,
            markdownHeadings(material.text),
            1,
            lines.length,
            location,
          ),
          text: summary,
        });
      } else {
        const range = ranges.get(revision ?? id) ?? initialRange;
        const first = Number(range.first);
        const last = Number(range.last);
        if (
          !Number.isSafeInteger(first) ||
          !Number.isSafeInteger(last) ||
          first < 1 ||
          last < first ||
          last > lines.length
        )
          return;
        materials.push({
          ...material,
          name: passageLabel(t, material.name, markdownHeadings(material.text), first, last),
          text: lines.slice(first - 1, last).join(""),
        });
      }
    }
    if (materials.length)
      return [
        {
          currentDraft: wholeDraftEdit ? currentDraft : undefined,
          materials,
          folderSearch: search,
        },
      ];
  }, [
    currentDraft,
    wholeDraftEdit,
    editing,
    entries,
    folderSearch,
    invalidLimit,
    limit,
    method,
    ranges,
    sources,
    summaries,
    t,
  ]);

  const tooLarge = useMemo(
    () =>
      limit !== undefined &&
      contexts?.some(
        (taskContext) => materialBytes({ selectedText: outgoingSelection, taskContext }) > limit,
      ),
    [limit, contexts, outgoingSelection],
  );
  const needsChoice =
    exceeded &&
    (sources.length > 0 || !!selectedText) &&
    (method === "full" || limit === undefined);
  const plan: MaterialPlan | undefined =
    !contexts || tooLarge || needsChoice
      ? undefined
      : { method, limit, selectedText: outgoingSelection, contexts };
  // The author can act on one of these at a time.
  let problem: MessageKey | undefined;
  if (invalidLimit) problem = "materials.capacity.invalidLimit";
  else if ((exceeded || tooLarge) && editing && !sources.length)
    problem = "materials.capacity.selectionLimit";
  else if (tooLarge) problem = "materials.capacity.tooLarge";
  else if (!contexts && method === "excerpt") problem = "materials.capacity.missingExcerpt";
  else if (!contexts && method === "batch")
    problem = editing ? "materials.capacity.batchComment" : "materials.capacity.batchLimit";
  const controls = (hasMaterial || folderSearch || exceeded) && (
    <div className="mint-panel space-y-2 text-[12.5px]">
      {exceeded && <ErrorNotice message="materials.capacity.rejected" />}
      <Disclosure needed={!plan || method !== "full"} summary={t("materials.capacity.title")}>
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            label={t("materials.capacity.limit")}
            type="number"
            min={1}
            controlClass="w-28 tabular-nums"
            value={limitInput}
            onChange={setLimit}
          />
          <Select
            label={t("materials.capacity.method")}
            className="flex-1 basis-36"
            value={method}
            onChange={(value) => setMethod(value as MaterialHandling)}
          >
            <option value="full">{t("materials.capacity.full")}</option>
            <option value="excerpt" disabled={!canChooseTextHandling}>
              {t("materials.capacity.excerpt")}
            </option>
            <option value="batch" disabled={!sources.length}>
              {t("materials.capacity.batch")}
            </option>
            <option value="summary" disabled={!canChooseTextHandling}>
              {t("materials.capacity.summary")}
            </option>
          </Select>
        </div>
        <p className="mint-hint">{t("materials.capacity.limitHelp")}</p>
        {method === "summary" && <p className="mint-hint">{t("materials.capacity.summaryHelp")}</p>}
        {(method === "excerpt" || method === "summary") &&
          textSources.map(({ id, revision, material }) => {
            const key = revision ?? id;
            const range = ranges.get(key) ?? initialRange;
            const lineCount = rawLines(material.text).length;
            return (
              <fieldset key={id} className="min-w-0 border-t border-(--mint-line) pt-2">
                <legend className="mint-legend mint-legend-sub">
                  {materialLabel(material, t)} ·{" "}
                  {t("materials.capacity.lineCount", { count: String(lineCount) })}
                </legend>
                {method === "summary" ? (
                  <TextArea
                    label={t("materials.capacity.summaryInput")}
                    rows={2}
                    value={summaries.get(key) ?? ""}
                    onChange={(value) =>
                      setSummaries((previous) => new Map(previous).set(key, value))
                    }
                  />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(["first", "last"] as const).map((end) => (
                      <TextField
                        key={end}
                        label={t(`materials.capacity.${end}`)}
                        type="number"
                        min={1}
                        max={lineCount}
                        controlClass="w-20 tabular-nums"
                        value={range[end]}
                        onChange={(value) =>
                          setRanges((ranges) =>
                            new Map(ranges).set(key, { ...range, [end]: value }),
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </fieldset>
            );
          })}
        {problem && (
          <p role="status" className="mint-notice mint-notice-warn">
            {t(problem)}
          </p>
        )}
      </Disclosure>
      {plan && recipient && method !== "full" && (
        <MaterialPlanPreview plan={plan} recipient={recipient} />
      )}
    </div>
  );

  return {
    plan,
    method,
    controls,
    /** The recipient refused this much material: the author has to choose what to send. */
    exceeded,
    reject(key: string) {
      setRejected((previous) => new Set(previous).add(key));
    },
  };
}

function MaterialPlanPreview({
  plan,
  recipient,
}: {
  readonly plan: MaterialPlan;
  readonly recipient: string;
}) {
  const t = useT();
  return (
    <section
      aria-label={t("materials.capacity.plan")}
      className="space-y-1 border-t border-(--mint-line) pt-2 text-[12.5px] wrap-anywhere"
    >
      <p className="font-medium">
        {t(`materials.capacity.${plan.method}`)} · {recipient}
      </p>
      {plan.selectedText !== undefined && (
        <details className="mint-disclosure">
          <summary>
            {t("writing.scope.selection")} ·{" "}
            {t("materials.capacity.lineCount", {
              count: String(rawLines(plan.selectedText).length),
            })}
          </summary>
          <pre className="mint-pre mint-scroll max-h-24">{plan.selectedText}</pre>
        </details>
      )}
      {plan.contexts.map((taskContext, batch) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: These entries are in send order.
        <div key={batch}>
          {plan.method === "batch" && (
            <p className="mint-label pt-1">
              {t("materials.capacity.batchNumber", {
                number: String(batch + 1),
                count: String(plan.contexts.length),
              })}
            </p>
          )}
          <MaterialDisclosureList materials={requestMaterials({ taskContext })} />
        </div>
      ))}
    </section>
  );
}
