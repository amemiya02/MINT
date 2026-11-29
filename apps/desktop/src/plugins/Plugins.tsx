import type { WordCount } from "@mint/editor";
import { useEffect, useId, useState } from "react";
import { type MessageKey, type Translate, useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Icon, type IconName } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import {
  addedPermissions,
  change,
  dailyJournal,
  epubExport,
  install,
  installations,
  isManifest,
  kanbanBoard,
  latexExport,
  notionImporter,
  type Permission,
  type PluginManifest,
  propertyTable,
  readStatistics,
  relationshipGraph,
  slidePresentation,
  tagBrowser,
  taskSummary,
  timingDiagrams,
  uninstall,
  update,
  writingStatistics,
  writingTemplates,
  zotero,
} from "./host.ts";

export function useInstallations() {
  const [items, setItems] = useState(installations);
  useEffect(() => {
    const refresh = () => setItems(installations());
    window.addEventListener("mint-plugin-change", refresh);
    window.addEventListener("storage", refresh);
    refresh();
    return () => {
      window.removeEventListener("mint-plugin-change", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return items;
}

/** The bundled plugins, in the order the catalogue lists them, with what each is for. */
const catalogue: readonly {
  readonly manifest: PluginManifest;
  readonly icon: IconName;
  readonly about: MessageKey;
}[] = [
  { manifest: writingStatistics, icon: "chart", about: "plugin.about.statistics" },
  { manifest: writingTemplates, icon: "template", about: "plugin.about.templates" },
  { manifest: dailyJournal, icon: "calendar", about: "plugin.about.journal" },
  { manifest: tagBrowser, icon: "tag", about: "plugin.about.tags" },
  { manifest: taskSummary, icon: "tasks", about: "plugin.about.tasks" },
  { manifest: relationshipGraph, icon: "graph", about: "plugin.about.graph" },
  { manifest: kanbanBoard, icon: "columns", about: "plugin.about.kanban" },
  { manifest: propertyTable, icon: "table", about: "plugin.about.properties" },
  { manifest: timingDiagrams, icon: "wave", about: "plugin.about.timing" },
  { manifest: notionImporter, icon: "download", about: "plugin.about.notion" },
  { manifest: epubExport, icon: "book", about: "plugin.about.epub" },
  { manifest: slidePresentation, icon: "slides", about: "plugin.about.slides" },
  { manifest: zotero, icon: "book", about: "plugin.about.zotero" },
  { manifest: latexExport, icon: "file", about: "plugin.about.latex" },
];
const known = (id: string) => catalogue.find((entry) => entry.manifest.id === id);

/** The icon a plugin is known by wherever it appears: its settings tile, its rail button. */
export const pluginIcon = (id: string): IconName => known(id)?.icon ?? "puzzle";

/** The plugin's mark: a soft tile, so a list of plugins scans by shape. */
function PluginTile({ id, quiet = false }: { id: string; quiet?: boolean }) {
  return (
    <span
      className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${
        quiet
          ? "bg-(--mint-bg) text-(--mint-muted)"
          : "bg-(--mint-accent-soft) text-(--mint-accent)"
      }`}
    >
      <Icon name={known(id)?.icon ?? "puzzle"} />
    </span>
  );
}

export function pluginName(m: PluginManifest, t: Translate) {
  if (m.id === dailyJournal.id) return t("journal.name");
  if (m.id === notionImporter.id) return t("notion.name");
  if (m.id === slidePresentation.id) return t("slides.name");
  if (m.id === latexExport.id) return t("plugin.latex");
  if (m.id === epubExport.id) return t("plugin.epub");
  if (m.id === timingDiagrams.id) return t("plugin.timing");
  if (m.id === writingTemplates.id) return t("plugin.templates");
  if (m.id === propertyTable.id) return t("plugin.properties");
  if (m.id === kanbanBoard.id) return t("kanban.name");
  if (m.id === relationshipGraph.id) return t("graph.name");
  if (m.id === taskSummary.id) return t("tasks.name");
  if (m.id === tagBrowser.id) return t("plugin.tags");
  return m.id === writingStatistics.id ? t("plugin.statistics") : m.name;
}

function permission(action: Permission, t: Translate) {
  if (action === "folder.journal.create") return t("journal.permission");
  if (action === "folder.status.write") return t("kanban.permission");
  if (action === "zotero.read") return t("zotero.permission");
  if (action === "archive.import") return t("notion.permission");
  if (action === "document.write") return t("plugin.write");
  return t(action === "folder.read" ? "plugin.folderRead" : "plugin.read");
}

export function PluginSettings({ platform }: { platform: Platform }) {
  const t = useT();
  const installed = useInstallations();
  const [pending, setPending] = useState<PluginManifest | null>(null);
  const [review, setReview] = useState<{ manifest: PluginManifest; added: Permission[] } | null>(
    null,
  );
  const [invalidFile, setInvalidFile] = useState(false);
  const [failed, setFailed] = useState(false);
  function apply(action: () => void) {
    // Any later plugin action supersedes the notice about an earlier rejected file.
    setInvalidFile(false);
    try {
      action();
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  const available = catalogue
    .map((entry) => entry.manifest)
    .filter((m) => !installed.some((i) => i.manifest.id === m.id));
  const headingId = useId();

  /** What a plugin being installed asks for, with the decision right under it. */
  const pendingReview = pending && (
    <fieldset className="my-2 rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-3 py-2.5">
      <legend className="sr-only">{pluginName(pending, t)}</legend>
      <p className="mint-label flex items-center gap-1.5">
        <Icon name="shield" size={14} />
        {t("plugin.permissionsAsked")}
      </p>
      <ul className="mt-1 mb-2.5 flex flex-col gap-0.5 ps-5 text-[13px]">
        {pending.permissions.map((p) => (
          <li key={p} className="list-disc">
            {permission(p, t)}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        {([true, false] as const).map((grant) => (
          <button
            type="button"
            className={`mint-btn mint-btn-sm ${grant ? "mint-btn-primary" : "bg-(--mint-bg)"}`}
            key={String(grant)}
            onClick={() =>
              apply(() => {
                install(pending, grant);
                setPending(null);
              })
            }
          >
            {t(grant ? "plugin.allow" : "plugin.deny")}
          </button>
        ))}
      </div>
    </fieldset>
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3 pe-8">
        <h3 id={headingId} className="mint-section-title">
          {t("plugin.title")}
        </h3>
        <button
          type="button"
          className="mint-btn"
          onClick={async () => {
            try {
              const file = await platform.pickFile(".json,application/json");
              if (!file) return;
              setPending(null);
              setReview(null);
              const manifest: unknown = file.size <= 65536 && JSON.parse(await file.text());
              if (!isManifest(manifest) || manifest.id.startsWith("mint.")) {
                setInvalidFile(true);
                return;
              }
              const current = installations().find((i) => i.manifest.id === manifest.id);
              if (current) {
                const added = addedPermissions(current.manifest, manifest);
                if (added.length) setReview({ manifest, added });
                else apply(() => update(manifest));
              } else setPending(manifest);
              setInvalidFile(false);
            } catch {
              setInvalidFile(true);
            }
          }}
        >
          <Icon name="plus" size={14} />
          {t("plugin.file")}
        </button>
      </div>
      {invalidFile && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.invalid")}
        </p>
      )}
      {failed && (
        <p role="alert" className="mint-notice mint-notice-error">
          {t("plugin.failed")}
        </p>
      )}
      {pending && !available.includes(pending) && (
        <div className="mint-group">
          <div className="py-1">
            <div className="flex min-h-13 items-center gap-3">
              <PluginTile id={pending.id} />
              <span className="text-[13px] font-medium">{pluginName(pending, t)}</span>
            </div>
            {pendingReview}
          </div>
        </div>
      )}
      {review && (
        <fieldset className="rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-3 py-2.5">
          <legend className="float-left mb-1 w-full text-[13px] font-medium">
            {t("plugin.update", { name: pluginName(review.manifest, t) })}
          </legend>
          <ul className="clear-both mb-2.5 flex flex-col gap-0.5 ps-5 text-[13px]">
            {review.added.map((p) => (
              <li key={p} className="list-disc">
                {permission(p, t)}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button
              type="button"
              className={`mint-btn mint-btn-sm mint-btn-primary`}
              onClick={() =>
                apply(() => {
                  update(review.manifest, review.added);
                  setReview(null);
                })
              }
            >
              {t("plugin.allowUpdate")}
            </button>
            <button
              type="button"
              className={`mint-btn mint-btn-sm bg-(--mint-bg)`}
              onClick={() => setReview(null)}
            >
              {t("plugin.keep")}
            </button>
          </div>
        </fieldset>
      )}
      {installed.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="mint-group-title">{t("plugin.installed")}</h4>
          <div className="mint-group">
            {installed.map((i) => {
              const about = known(i.manifest.id)?.about;
              return (
                <fieldset
                  aria-label={pluginName(i.manifest, t)}
                  key={i.manifest.id}
                  className="flex min-w-0 flex-col gap-2 py-2.5"
                >
                  <div className="flex items-center gap-3">
                    <PluginTile id={i.manifest.id} quiet={!i.enabled} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium">
                          {pluginName(i.manifest, t)}
                        </span>
                        {!i.enabled && <span className="mint-badge">{t("plugin.off")}</span>}
                      </div>
                      {about && <p className="mint-hint truncate">{t(about)}</p>}
                    </div>
                    <button
                      type="button"
                      className="mint-btn mint-btn-sm"
                      onClick={() => apply(() => change(i.manifest.id, { enabled: !i.enabled }))}
                    >
                      {t(i.enabled ? "plugin.disable" : "plugin.enable")}
                    </button>
                    <button
                      type="button"
                      className={`mint-btn mint-btn-sm mint-btn-ghost mint-btn-danger`}
                      onClick={() => apply(() => uninstall(i.manifest.id))}
                    >
                      {t("plugin.uninstall")}
                    </button>
                  </div>
                  <ul className="flex flex-col gap-1 ps-11">
                    {i.manifest.permissions.map((p) => {
                      const granted = i.grants.includes(p);
                      return (
                        <li key={p}>
                          <div className="flex min-h-6 items-center gap-2 text-[12.5px]">
                            <span
                              role="img"
                              aria-label={t(granted ? "plugin.granted" : "plugin.notGranted")}
                              className={`size-1.5 shrink-0 rounded-full ${
                                granted ? "bg-(--mint-success-fg)" : "bg-(--mint-muted) opacity-50"
                              }`}
                            />
                            <small
                              className={`text-[12.5px] ${granted ? "" : "text-(--mint-muted)"}`}
                            >
                              {permission(p, t)}
                            </small>
                            <button
                              type="button"
                              className="mint-link ms-auto shrink-0"
                              onClick={() =>
                                apply(() =>
                                  change(i.manifest.id, { permission: p, granted: !granted }),
                                )
                              }
                            >
                              {t(granted ? "plugin.revoke" : "plugin.allow")}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {"diagram" in i.manifest && (
                    <details className="mint-disclosure ps-11">
                      <summary>{t("plugin.exampleMarkdown")}</summary>
                      <pre className="mint-pre select-all">
                        {["```timing", "CLK: 0101", "ACK: 0011", "```"].join("\n")}
                      </pre>
                    </details>
                  )}
                </fieldset>
              );
            })}
          </div>
        </div>
      )}
      {available.length > 0 && (
        <div className="flex flex-col gap-2">
          {installed.length > 0 && <h4 className="mint-group-title">{t("plugin.available")}</h4>}
          <div className="mint-group">
            {available.map((m) => (
              <div key={m.id} className="py-1">
                <fieldset
                  aria-label={pluginName(m, t)}
                  className="flex min-h-13 items-center gap-3"
                >
                  <PluginTile id={m.id} quiet />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">
                      {pluginName(m, t)}
                    </span>
                    <p className="mint-hint truncate">{t(known(m.id)?.about ?? "plugin.title")}</p>
                  </div>
                  <button
                    type="button"
                    className="mint-btn mint-btn-sm"
                    aria-label={
                      m.id === writingTemplates.id ? t("plugin.installTemplates") : undefined
                    }
                    onClick={() => {
                      setReview(null);
                      setPending(m);
                    }}
                  >
                    {t("plugin.install")}
                  </button>
                </fieldset>
                {pending === m && pendingReview}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function PluginEntries({ readDocument }: { readDocument: () => WordCount | null }) {
  const t = useT();
  const items = useInstallations().filter((i) => i.enabled && "statistics" in i.manifest);
  if (items.length === 0) return null;
  // Shown inside the status bar, beside the counts the views expand on.
  return (
    <nav aria-label={t("plugin.title")} className="flex items-center gap-0.5">
      {items.map((i) => (
        <PluginEntry key={i.manifest.id} manifest={i.manifest} readDocument={readDocument} />
      ))}
    </nav>
  );
}

interface DocumentViewProps {
  manifest: PluginManifest;
  readDocument: () => WordCount | null;
}

function PluginEntry({ manifest, readDocument }: DocumentViewProps) {
  const t = useT();
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mint-statusbar-btn mint-statusbar-icon"
        title={pluginName(manifest, t)}
        onClick={() => setOpened(true)}
      >
        <Icon name={known(manifest.id)?.icon ?? "puzzle"} size={14} />
        <span className="sr-only">{pluginName(manifest, t)}</span>
      </button>
      {opened && (
        <PluginView
          manifest={manifest}
          readDocument={readDocument}
          onClose={() => setOpened(false)}
        />
      )}
    </>
  );
}

function PluginView({
  manifest,
  readDocument,
  onClose,
}: DocumentViewProps & { onClose: () => void }) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const result = readStatistics(manifest.id, readDocument);
  return (
    <dialog
      {...props}
      aria-label={pluginName(manifest, t)}
      className="mint-dialog m-auto w-[min(22rem,calc(100%-2rem))] p-5"
    >
      <h2 className="mint-dialog-title mb-3">{pluginName(manifest, t)}</h2>
      {result.status === "denied" ? (
        <p role="alert">{t("plugin.denied")}</p>
      ) : result.status === "empty" ? (
        <p>{t("plugin.empty")}</p>
      ) : (
        result.rows.map((row) => (
          <p key={row.metric}>{t(`plugin.${row.metric}`, { count: String(row.value) })}</p>
        ))
      )}
      <button type="button" className="mint-btn mt-4" onClick={close}>
        {t("settings.close")}
      </button>
    </dialog>
  );
}
