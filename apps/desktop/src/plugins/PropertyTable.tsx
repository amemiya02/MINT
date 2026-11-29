import { stringify } from "yaml";
import { useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import type { FolderViewProps } from "./folder-documents.ts";
import { useFolderProperties } from "./folder-properties.ts";
import { canReadFolder } from "./host.ts";
import { pluginName } from "./Plugins.tsx";

function propertyText(value: unknown): string {
  return typeof value === "object" && value !== null
    ? stringify(value, { collectionStyle: "flow", lineWidth: 0 }).trimEnd()
    : String(value);
}

export function PropertyTable(props: FolderViewProps) {
  const { manifest, folder, granted, onOpen } = props;
  const { documents, failed } = useFolderProperties(props);
  const t = useT();
  const columns = [...new Set(documents?.flatMap((d) => Object.keys(d.properties)))].sort((a, b) =>
    a.localeCompare(b),
  );
  return (
    <aside
      aria-label={pluginName(manifest, t)}
      className="mint-scroll flex h-full w-96 max-w-[55%] shrink-0 flex-col gap-2 overflow-auto border-r border-(--mint-line) bg-(--mint-sidebar-bg) p-2 text-[13px]"
    >
      <h2 className="mint-pane-title px-2 py-1">{pluginName(manifest, t)}</h2>
      {!granted ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderDenied")}
        </p>
      ) : !folder ? (
        <p className="mint-hint px-2">{t("plugin.propertyFolder")}</p>
      ) : failed ? (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.folderError")}
        </p>
      ) : !documents ? (
        <p className="mint-working px-2">{t("plugin.loadingProperties")}</p>
      ) : !documents.length ? (
        <p className="mint-hint px-2">{t("plugin.noDocuments")}</p>
      ) : (
        <table className="w-full border-collapse text-left text-[13px] [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_th]:px-2 [&_th]:py-1.5 [&_th]:align-top [&_tbody_tr]:border-t [&_tbody_tr]:border-(--mint-line) [&_thead_th]:text-[12px] [&_thead_th]:font-medium [&_thead_th]:whitespace-nowrap [&_thead_th]:text-(--mint-muted)">
          <thead>
            <tr>
              <th scope="col">{t("plugin.documentColumn")}</th>
              {columns.map((k) => (
                <th key={k} scope="col">
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {documents.map(({ path, properties }) => (
              <tr key={path}>
                <th scope="row" className="font-normal">
                  <button
                    type="button"
                    className="mint-link break-all text-[13px] font-medium"
                    onClick={() => {
                      if (canReadFolder(manifest.id)) onOpen(path);
                    }}
                  >
                    {relativePath(folder, path)}
                  </button>
                </th>
                {columns.map((k) => (
                  <td
                    key={k}
                    className={Object.hasOwn(properties, k) ? "break-words" : "text-(--mint-muted)"}
                  >
                    {Object.hasOwn(properties, k) ? propertyText(properties[k]) : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </aside>
  );
}
