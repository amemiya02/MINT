import { useEffect, useId, useMemo, useState } from "react";
import { useT } from "../i18n/index.ts";
import { baseName } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { activeExportFormats } from "../plugins/host.ts";
import { NotionImport } from "../plugins/NotionImport.tsx";
import { pluginName, useInstallations } from "../plugins/Plugins.tsx";
import type { PageLayout, PreviewWindow } from "../print/preview.ts";
import { dialectOf } from "../settings/dialect.ts";
import { useSettings } from "../settings/useSettings.ts";
import { findBuiltinTheme } from "../theme/catalog.ts";
import { ThemeOptions } from "../theme/ThemeOptions.tsx";
import { useTheme } from "../theme/useTheme.ts";
import { useModalDialog } from "../window/useModalDialog.ts";
import { documentHtml, type HtmlExportChoice } from "./html-export.ts";

export type ExportFormat = "html" | "pdf" | "docx";

interface ExportDialogProps {
  readonly platform: Platform;
  readonly initialFormat: ExportFormat | undefined;
  /** The document to export. */
  readonly path: string | null;
  readonly onOpenFolder: (path: string) => Promise<void>;
  /** Its current text, unsaved edits included. */
  readonly getText: () => string;
  readonly onClose: () => void;
}

/** One setting in the grouped list: its name on the left, its control on the right. */
const rowClass = "mint-row-main min-h-11 py-1.5";

/** The document's name without its Markdown extension. */
function stem(path: string): string {
  return baseName(path).replace(/\.(md|markdown|mdown|mkd|txt)$/i, "");
}

/**
 * Export the current document as editable Word content, styled HTML or a printed PDF.
 */
export function ExportDialog({
  platform,
  initialFormat,
  path,
  getText,
  onOpenFolder,
  onClose,
}: ExportDialogProps) {
  const t = useT();
  const { settings } = useSettings();
  const { folder, themes } = useTheme();
  const { close, props: dialogProps } = useModalDialog(onClose);
  const titleId = useId();
  const formatId = useId();
  const installations = useInstallations();
  const formats = activeExportFormats(installations);
  const importers = installations.filter((i) => i.enabled && "importer" in i.manifest);
  const [selectedFormat, setFormat] = useState<string>(
    initialFormat ?? (path ? "html" : `import:${importers[0]?.manifest.id ?? ""}`),
  );
  const removed =
    selectedFormat.startsWith("import:") &&
    !importers.some(({ manifest }) => `import:${manifest.id}` === selectedFormat);
  const format = removed && path ? "html" : selectedFormat;
  const importing = format.startsWith("import:");
  const unavailable =
    !importing && !["html", "pdf", "docx"].includes(format) && !formats.has(format);
  const themeId = useId();
  const appearanceId = useId();
  const imagesId = useId();
  const [appearances, setAppearances] = useState<
    Record<"html" | "pdf", HtmlExportChoice["appearance"]>
  >(() => ({
    html: document.documentElement.dataset.appearance === "dark" ? "dark" : "light",
    pdf: "light",
  }));
  const [options, setOptions] = useState(() => ({
    // The look on screen: the theme in use and the current appearance.
    theme:
      findBuiltinTheme(settings.theme)?.id ??
      (themes.includes(settings.theme) ? settings.theme : ""),
    // The print window has no folder to resolve images against: PDFs always embed them.
    embedImages: true,
  }));
  const choice = { ...options, appearance: appearances[format === "pdf" ? "pdf" : "html"] };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!busy && !path && removed) close();
  }, [busy, path, removed, close]);

  const [layout, setLayout] = useState<PageLayout>({
    paper: "A4",
    margin: 16,
    font: Math.round(settings.fontSize * 0.75),
  });
  const pdfText = format === "pdf" ? getText() : null;
  const appearance = choice.appearance;
  const theme = choice.theme;
  const request = useMemo(
    () =>
      pdfText === null || !path
        ? null
        : {
            source: {
              platform,
              path,
              text: pdfText,
              settings,
              themeFolder: folder,
              title: stem(path),
            },
            choice: { appearance, theme, embedImages: true, forPreview: true },
          },
    [pdfText, appearance, theme, platform, path, settings, folder],
  );
  const [source, setSource] = useState<{
    request: typeof request;
    html: string;
    generation: number;
  } | null>(null);
  useEffect(() => {
    if (!request) return;
    let current = true;
    setError(null);
    documentHtml(request.source, request.choice)
      .then((html) => {
        if (current)
          setSource((previous) => ({ request, html, generation: (previous?.generation ?? 0) + 1 }));
      })
      .catch((reason) => {
        if (current) setError(String(reason));
      });
    return () => {
      current = false;
    };
  }, [request]);
  const layoutKey = [source?.generation, layout.paper, layout.margin, layout.font].join("/");
  const [preview, setPreview] = useState<{ key: string; html: string; count: number } | null>(null);
  const ready = source?.request === request && preview?.key === layoutKey;

  const exportFile = async () => {
    if (!path || importing) return;
    setBusy(true);
    setError(null);
    try {
      const name = stem(path);
      const pdf = format === "pdf";
      const codec = formats.get(format);
      if (pdf && (!preview || !ready)) throw new Error(t("export.pdf.preview"));
      const extension = codec?.extension ?? format;
      const label = codec?.label ?? format.toUpperCase();
      const title = codec
        ? t("export.plugin.saveTitle", { format: label })
        : t(
            pdf
              ? "export.pdf.saveTitle"
              : format === "docx"
                ? "export.docx.saveTitle"
                : "export.html.saveTitle",
          );
      const target =
        pdf && !platform.savesPdfDirectly
          ? undefined
          : await platform.showSaveDialog({
              knownPaths: [path],
              title,
              defaultPath: `${path.slice(0, path.length - baseName(path).length)}${name}.${extension}`,
              filters: [
                { name: label, extensions: format === "html" ? ["html", "htm"] : [extension] },
              ],
            });
      if (target === null) {
        close();
        return;
      }
      if (target === path) throw new Error(t("export.chooseAnotherFile"));
      if (pdf && preview) {
        await platform.printDocument(preview.html, {
          title: name,
          paper: layout.paper,
          ...(target ? { target } : {}),
        });
      } else if (target && format === "docx") {
        const { documentDocx } = await import("./docx-export.ts");
        await platform.writeBinaryFile(
          target,
          await documentDocx(platform, path, getText(), settings),
        );
      } else if (target && format === "html") {
        await platform.writeTextFile(
          target,
          await documentHtml(
            { platform, path, text: getText(), settings, themeFolder: folder, title: name },
            choice,
          ),
        );
      } else if (target && codec) {
        const requireGrant = () => {
          const current = activeExportFormats().get(format);
          if (!current || JSON.stringify(current.definition) !== JSON.stringify(codec.definition))
            throw new Error(t("plugin.denied"));
        };
        requireGrant();
        const content = await codec.encode({
          title: name,
          text: getText(),
          dialect: dialectOf(settings),
          language: document.documentElement.lang || platform.locale,
        });
        requireGrant();
        if (typeof content === "string") await platform.writeTextFile(target, content);
        else await platform.writeBinaryFile(target, content);
      } else throw new Error(t("export.plugin.unavailable"));
      close();
    } catch (e) {
      setError(t("export.html.failed", { reason: e instanceof Error ? e.message : String(e) }));
      setBusy(false);
    }
  };

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else dialogProps.onCancel(e);
      }}
      style={format === "pdf" ? { width: "min(46rem, calc(100% - 2rem))" } : undefined}
      className="mint-dialog m-auto w-[min(26rem,calc(100%-2rem))] p-0 text-[13px]"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void exportFile();
        }}
      >
        <h2 id={titleId} className="mint-dialog-title px-5 pt-4 pb-1">
          {t(
            initialFormat === undefined
              ? "export.title"
              : format === "pdf"
                ? "export.pdf.title"
                : "export.html.title",
          )}
        </h2>
        <div className="flex flex-col gap-3 px-5 py-3">
          <div className="mint-group empty:hidden">
            {initialFormat === undefined && (
              <div className={rowClass}>
                <label htmlFor={formatId}>{t("export.format")}</label>
                <select
                  id={formatId}
                  value={format}
                  disabled={busy}
                  className="mint-field min-w-36"
                  onChange={(event) => setFormat(event.target.value)}
                >
                  <option disabled={!path} value="html">
                    HTML
                  </option>
                  <option disabled={!path} value="pdf">
                    PDF
                  </option>
                  <option disabled={!path} value="docx">
                    DOCX
                  </option>
                  {unavailable && (
                    <option value={format} disabled>
                      {t("export.plugin.unavailable")}
                    </option>
                  )}
                  {[...formats].map(([key, codec]) => (
                    <option disabled={!path} key={key} value={key}>
                      {codec.label}
                    </option>
                  ))}
                  {importers.map(({ manifest }) => (
                    <option key={manifest.id} value={`import:${manifest.id}`}>
                      {pluginName(manifest, t)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {(format === "html" || format === "pdf") && (
              <>
                <div className={rowClass}>
                  <label htmlFor={themeId}>{t("settings.theme")}</label>
                  <select
                    id={themeId}
                    value={choice.theme}
                    onChange={(e) => setOptions({ ...options, theme: e.target.value })}
                    className="mint-field min-w-36"
                  >
                    <ThemeOptions customThemes={themes} />
                  </select>
                </div>
                <div className={rowClass}>
                  <label htmlFor={appearanceId}>{t("settings.appearance")}</label>
                  <select
                    id={appearanceId}
                    value={choice.appearance}
                    onChange={(e) =>
                      setAppearances({
                        ...appearances,
                        [format]: e.target.value === "dark" ? "dark" : "light",
                      })
                    }
                    className="mint-field min-w-36"
                  >
                    <option value="light">{t("settings.appearance.light")}</option>
                    <option value="dark">{t("settings.appearance.dark")}</option>
                  </select>
                </div>
              </>
            )}
            {format === "html" && (
              <div className={rowClass}>
                <label htmlFor={imagesId}>{t("export.html.embedImages")}</label>
                <input
                  id={imagesId}
                  type="checkbox"
                  checked={choice.embedImages}
                  onChange={(e) => setOptions({ ...options, embedImages: e.target.checked })}
                  className="mint-switch"
                />
              </div>
            )}
            {format === "pdf" && (
              <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 py-2">
                <label className="flex items-center gap-2">
                  {t("export.pdf.paper")}{" "}
                  <select
                    className="mint-field"
                    value={layout.paper}
                    onChange={(event) =>
                      setLayout({ ...layout, paper: event.target.value as PageLayout["paper"] })
                    }
                  >
                    {["A4", "A5", "Letter"].map((size) => (
                      <option key={size}>{size}</option>
                    ))}
                  </select>
                </label>
                {(["margin", "font"] as const).map((key) => (
                  <label key={key} className="flex items-center gap-2">
                    {t(key === "margin" ? "export.pdf.margins" : "export.pdf.font")}{" "}
                    <input
                      type="number"
                      className="mint-field w-16"
                      value={Number.isFinite(layout[key]) ? layout[key] : ""}
                      min={key === "margin" ? 0 : 6}
                      max={key === "margin" ? 50 : 48}
                      onChange={(event) =>
                        setLayout({ ...layout, [key]: event.target.valueAsNumber })
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
          {importing && (
            <NotionImport
              key={format}
              id={format.slice(7)}
              platform={platform}
              busy={busy}
              setBusy={setBusy}
              onOpenFolder={async (folder) => {
                await onOpenFolder(folder);
                close();
              }}
            />
          )}
          {format === "pdf" && (
            <>
              {source &&
                source.request === request &&
                Number.isFinite(layout.margin) &&
                layout.margin >= 0 &&
                layout.margin <= 50 &&
                layout.font >= 6 &&
                layout.font <= 48 && (
                  <iframe
                    key={layoutKey}
                    title={t("export.pdf.preview")}
                    src="/pdf-preview.html"
                    className="h-[36vh] w-full rounded-(--mint-radius-m) border border-(--mint-line)"
                    onLoad={async (event) => {
                      const frame = event.currentTarget;
                      try {
                        const result = await (frame.contentWindow as PreviewWindow).paginate(
                          source.html,
                          layout,
                        );
                        if (frame.isConnected) setPreview({ ...result, key: layoutKey });
                      } catch (reason) {
                        if (frame.isConnected) setError(String(reason));
                      }
                    }}
                  />
                )}
              {ready && (
                <output className="mint-hint">
                  {t("export.pdf.pages", { count: String(preview.count) })}
                </output>
              )}
              {!platform.savesPdfDirectly && <p className="mint-hint">{t("export.pdf.hint")}</p>}
            </>
          )}
          {error && !importing && (
            <p role="alert" className="mint-notice mint-notice-error">
              {error}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 pt-1 pb-4">
          <button type="button" disabled={busy} onClick={close} className="mint-btn">
            {t("export.html.cancel")}
          </button>
          {!importing && (
            <button
              type="submit"
              disabled={busy || unavailable || (format === "pdf" && !ready)}
              className="mint-btn mint-btn-primary"
            >
              {busy && <span className="mint-spinner" />}
              {t(
                busy
                  ? "export.html.exporting"
                  : format === "pdf"
                    ? platform.savesPdfDirectly
                      ? "export.pdf.save"
                      : "export.pdf.print"
                    : "export.html.export",
              )}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
