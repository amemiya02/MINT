import type { WordCount } from "@mint/editor";
import { useEffect, useId, useState } from "react";
import { type MessageKey, type Translate, useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";
import { Icon, type IconName } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import {
  addedPermissions,
  change,
  dailyJournal,
  install,
  installations,
  isManifest,
  type Permission,
  type PluginManifest,
  readStatistics,
  uninstall,
  update,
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

const bundled = (
  id: string,
  name: string,
  permissions: Permission[],
  capability: Partial<PluginManifest>,
): PluginManifest => ({ apiVersion: 1, id: `mint.${id}`, name, permissions, ...capability });

/** The bundled plugins, in the order the catalogue lists them, with what each is for. */
const catalogue: readonly {
  readonly manifest: PluginManifest;
  /** Absent if the manifest's own name serves every language. */
  readonly name?: MessageKey;
  readonly icon: IconName;
  readonly about: MessageKey;
}[] = [
  {
    manifest: bundled("writing-templates", "Writing templates", ["document.write"], {
      templates: [
        { name: "Meeting notes", text: "## Meeting notes\n\n- " },
        { name: "Checklist", text: "- [ ] " },
      ],
    }),
    name: "plugin.templates",
    icon: "template",
    about: "plugin.about.templates",
  },
  { manifest: dailyJournal, name: "journal.name", icon: "calendar", about: "plugin.about.journal" },
  {
    manifest: bundled("tag-browser", "Tag browser", ["folder.read"], { sidebar: "tags" }),
    name: "plugin.tags",
    icon: "tag",
    about: "plugin.about.tags",
  },
  {
    manifest: bundled("task-summary", "Task summary", ["folder.read"], { sidebar: "tasks" }),
    name: "tasks.name",
    icon: "tasks",
    about: "plugin.about.tasks",
  },
  {
    manifest: bundled("relationship-graph", "Relationship graph", ["folder.read"], {
      sidebar: "graph",
    }),
    name: "graph.name",
    icon: "graph",
    about: "plugin.about.graph",
  },
  {
    manifest: bundled("kanban-board", "Kanban board", ["folder.read", "folder.status.write"], {
      sidebar: "kanban",
    }),
    name: "kanban.name",
    icon: "columns",
    about: "plugin.about.kanban",
  },
  {
    manifest: bundled("property-table", "Property table", ["folder.read"], {
      sidebar: "properties",
    }),
    name: "plugin.properties",
    icon: "table",
    about: "plugin.about.properties",
  },
  {
    manifest: bundled("timing-diagrams", "Digital timing diagrams", ["document.read"], {
      diagram: "timing",
    }),
    name: "plugin.timing",
    icon: "wave",
    about: "plugin.about.timing",
  },
  {
    manifest: bundled("notion-import", "Notion import", ["archive.import"], { importer: "notion" }),
    name: "notion.name",
    icon: "download",
    about: "plugin.about.notion",
  },
  {
    manifest: bundled("epub-export", "EPUB export", ["document.read"], { exportFormat: "epub" }),
    name: "plugin.epub",
    icon: "book",
    about: "plugin.about.epub",
  },
  {
    manifest: bundled("slides", "Slide presentation", ["document.read"], {
      presentation: "slides",
    }),
    name: "slides.name",
    icon: "slides",
    about: "plugin.about.slides",
  },
  {
    manifest: bundled("zotero", "Zotero", ["zotero.read", "document.write"], {
      citation: "zotero",
    }),
    icon: "book",
    about: "plugin.about.zotero",
  },
  {
    manifest: bundled("latex-export", "LaTeX export", ["document.read"], { exportFormat: "latex" }),
    name: "plugin.latex",
    icon: "file",
    about: "plugin.about.latex",
  },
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
      <Icon name={pluginIcon(id)} />
    </span>
  );
}

/** A bundled plugin's name in the UI language; other packages bring their own. */
export function pluginName(manifest: PluginManifest, t: Translate) {
  const name = known(manifest.id)?.name;
  return name ? t(name) : manifest.name;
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
  /** A plugin to install, or an update that wants more than the plugin has, awaiting a decision. */
  const [review, setReview] = useState<{
    readonly manifest: PluginManifest;
    readonly asked: readonly Permission[];
    readonly update: boolean;
  } | null>(null);
  const [problem, setProblem] = useState<"plugin.invalid" | "plugin.failed" | null>(null);
  function apply(action: () => void) {
    try {
      action();
      setProblem(null);
    } catch {
      setProblem("plugin.failed");
    }
  }
  const available = catalogue
    .map((entry) => entry.manifest)
    .filter((m) => !installed.some((i) => i.manifest.id === m.id));
  const headingId = useId();

  function decide(
    { manifest, asked, update: updating }: NonNullable<typeof review>,
    grant: boolean,
  ) {
    apply(() => {
      if (!updating) install(manifest, grant);
      else if (grant) update(manifest, asked);
      setReview(null);
    });
  }
  const reviewTitle =
    review &&
    (review.update
      ? t("plugin.update", { name: pluginName(review.manifest, t) })
      : pluginName(review.manifest, t));
  /** What the plugin asks for, with the decision right under it. */
  const reviewed = review && (
    <fieldset className="my-2 rounded-(--mint-radius-m) bg-(--mint-accent-soft) px-3 py-2.5">
      <legend className="sr-only">{reviewTitle}</legend>
      <p className="mint-label flex items-center gap-1.5">
        <Icon name="shield" size={14} />
        {t("plugin.permissionsAsked")}
      </p>
      <ul className="mt-1 mb-2.5 flex flex-col gap-0.5 ps-5 text-[13px]">
        {review.asked.map((p) => (
          <li key={p} className="list-disc">
            {permission(p, t)}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        {([true, false] as const).map((grant) => (
          <Button
            className={`mint-btn-sm ${grant ? "mint-btn-primary" : "bg-(--mint-bg)"}`}
            key={String(grant)}
            onClick={() => decide(review, grant)}
          >
            {t(
              review.update
                ? grant
                  ? "plugin.allowUpdate"
                  : "plugin.keep"
                : grant
                  ? "plugin.allow"
                  : "plugin.deny",
            )}
          </Button>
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
        <Button
          onClick={async () => {
            try {
              const file = await platform.pickFile(".json,application/json");
              if (!file) return;
              setReview(null);
              const manifest: unknown = file.size <= 65536 && JSON.parse(await file.text());
              if (!isManifest(manifest) || manifest.id.startsWith("mint."))
                throw new Error("Unsupported package");
              setProblem(null);
              const current = installations().find((i) => i.manifest.id === manifest.id);
              const added = current ? addedPermissions(current.manifest, manifest) : [];
              if (!current) setReview({ manifest, asked: manifest.permissions, update: false });
              else if (added.length) setReview({ manifest, asked: added, update: true });
              else apply(() => update(manifest));
            } catch {
              setProblem("plugin.invalid");
            }
          }}
        >
          <Icon name="plus" size={14} />
          {t("plugin.file")}
        </Button>
      </div>
      {problem && <ErrorNotice message={problem} />}
      {review && !available.includes(review.manifest) && (
        <div className="mint-group">
          <div className="py-1">
            <div className="flex min-h-13 items-center gap-3">
              <PluginTile id={review.manifest.id} />
              <span className="text-[13px] font-medium">{reviewTitle}</span>
            </div>
            {reviewed}
          </div>
        </div>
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
                    <Button
                      className="mint-btn-sm"
                      onClick={() => apply(() => change(i.manifest.id, { enabled: !i.enabled }))}
                    >
                      {t(i.enabled ? "plugin.disable" : "plugin.enable")}
                    </Button>
                    <Button
                      className={`mint-btn-sm mint-btn-ghost mint-btn-danger`}
                      onClick={() => apply(() => uninstall(i.manifest.id))}
                    >
                      {t("plugin.uninstall")}
                    </Button>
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
                  <Button
                    className="mint-btn-sm"
                    aria-label={
                      m.id === "mint.writing-templates" ? t("plugin.installTemplates") : undefined
                    }
                    onClick={() => setReview({ manifest: m, asked: m.permissions, update: false })}
                  >
                    {t("plugin.install")}
                  </Button>
                </fieldset>
                {review?.manifest === m && reviewed}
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
        <Icon name={pluginIcon(manifest.id)} size={14} />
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
      <Button className="mt-4" onClick={close}>
        {t("settings.close")}
      </Button>
    </dialog>
  );
}
