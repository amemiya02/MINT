import { useMemo, useState } from "react";
import { useFolderValues } from "../folder/useFolderValues.ts";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { useBatches } from "../ui/useBatches.tsx";
import { FolderPluginPane, type FolderViewProps, permittedFolder } from "./FolderPluginPane.tsx";
import { documentProperties, propertyText, sortedBy } from "./folder-properties.ts";

/** The column the table is sorted by: a property key, or `null` for the document column. */
interface Sort {
  key: string | null;
  descending: boolean;
}

/** Up/down chevrons; only the sorted direction is drawn solid. */
function SortMark({ sorted }: { sorted: "ascending" | "descending" | undefined }) {
  return (
    <svg
      viewBox="0 0 10 14"
      width={8}
      height={11}
      fill="currentColor"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M5 1l4 5H1z" opacity={sorted === "ascending" ? 1 : sorted ? 0.2 : 0.35} />
      <path d="M5 13l4-5H1z" opacity={sorted === "descending" ? 1 : sorted ? 0.2 : 0.35} />
    </svg>
  );
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
}: {
  label: string;
  column: string | null;
  sort: Sort | null;
  onSort: (sort: Sort) => void;
}) {
  const active = sort?.key === column;
  const sorted = active ? (sort.descending ? "descending" : "ascending") : undefined;
  return (
    <th scope="col" aria-sort={sorted}>
      <button
        type="button"
        className={`inline-flex items-center gap-1 rounded-[3px] whitespace-nowrap hover:text-(--mint-fg) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--mint-accent) ${active ? "text-(--mint-fg)" : ""}`}
        onClick={() => onSort({ key: column, descending: active && !sort.descending })}
      >
        {label}
        <SortMark sorted={sorted} />
      </button>
    </th>
  );
}

export function PropertyTable(props: FolderViewProps) {
  const { index, root, open } = permittedFolder(props);
  const { state, values: documents } = useFolderValues(index, documentProperties);
  const [sort, setSort] = useState<Sort | null>(null);
  const t = useT();
  const columns = useMemo(
    () =>
      [...new Set(documents.flatMap((d) => Object.keys(d.properties)))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [documents],
  );
  const rows = useMemo(() => {
    if (!sort) return documents;
    const { key, descending } = sort;
    return sortedBy(
      documents,
      ({ path, properties }) =>
        key === null
          ? relativePath(root, path)
          : Object.hasOwn(properties, key)
            ? properties[key]
            : undefined,
      descending,
    );
  }, [documents, sort, root]);
  const { limit, more } = useBatches(rows.length, { list: sort });
  return (
    <FolderPluginPane
      {...props}
      width="w-[44rem] max-w-[70%]"
      state={state}
      empty={rows.length === 0}
      needFolderText="plugin.propertyFolder"
      loadingText="plugin.loadingProperties"
      emptyText="plugin.noDocuments"
    >
      {/* Wide front matter scrolls sideways here instead of squeezing every column. */}
      <div className="mint-scroll min-h-0 overflow-auto">
        <table className="min-w-full border-collapse text-left text-[13px] [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:px-2 [&_th]:py-1.5 [&_th]:align-top [&_tbody_tr]:border-t [&_tbody_tr]:border-(--mint-line) [&_thead_th]:text-[12px] [&_thead_th]:font-medium [&_thead_th]:whitespace-nowrap [&_thead_th]:text-(--mint-muted)">
          <thead>
            <tr>
              <SortHeader
                label={t("plugin.documentColumn")}
                column={null}
                sort={sort}
                onSort={setSort}
              />
              {columns.map((k) => (
                <SortHeader key={k} label={k} column={k} sort={sort} onSort={setSort} />
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map(({ path, properties }) => (
              <tr key={path}>
                <th scope="row" className="font-normal">
                  <button
                    type="button"
                    className="mint-link block w-max min-w-32 max-w-64 break-words text-[13px] font-medium"
                    onClick={() => open(path)}
                  >
                    {relativePath(root, path)}
                  </button>
                </th>
                {columns.map((k) => (
                  <td key={k} className={Object.hasOwn(properties, k) ? "" : "text-(--mint-muted)"}>
                    <div className="min-w-24 max-w-72 break-words">
                      {Object.hasOwn(properties, k) ? propertyText(properties[k]) : "—"}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {more}
      </div>
    </FolderPluginPane>
  );
}
