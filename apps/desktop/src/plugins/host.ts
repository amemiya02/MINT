import type { WordCount } from "@mint/editor";

import { codecFor, isPluginFormat, type PluginFormat } from "./export-formats.ts";

export type Permission =
  | "document.read"
  | "document.write"
  | "folder.journal.create"
  | "folder.read"
  | "folder.status.write"
  | "archive.import"
  | "zotero.read";

/** Packages declare the host operations they use. */
export interface PluginManifest {
  apiVersion: 1;
  id: string;
  name: string;
  permissions: Permission[];
  statistics?: (keyof WordCount)[];
  templates?: { name: string; text: string }[];
  exportFormat?: PluginFormat;
  sidebar?: "tags" | "properties" | "kanban" | "graph" | "tasks";
  presentation?: "slides";
  diagram?: "timing";
  citation?: "zotero";
  importer?: "notion";
  journalTemplate?: string;
}

/** The other bundled plugins need no name in code: `Plugins.tsx` lists them all. */
export const dailyJournal: PluginManifest = {
  apiVersion: 1,
  id: "mint.daily-journal",
  name: "Daily journal",
  permissions: ["folder.journal.create"],
  journalTemplate: "# {{date}}\n\n",
};

interface Installation {
  manifest: PluginManifest;
  enabled: boolean;
  grants: Permission[];
}

const prefix = "mint.plugin.v1.";
const metrics = new Set(["words", "characters", "readingMinutes"]);

/** Capabilities that name one thing MINT does, with the permissions it takes. */
const fixedCapabilities: Record<string, { value: string; needs: Permission[] }> = {
  citation: { value: "zotero", needs: ["zotero.read", "document.write"] },
  importer: { value: "notion", needs: ["archive.import"] },
  presentation: { value: "slides", needs: ["document.read"] },
  diagram: { value: "timing", needs: ["document.read"] },
};

function isTemplate(value: unknown): value is NonNullable<PluginManifest["templates"]>[number] {
  const { name, text } = (value ?? {}) as Record<string, unknown>;
  return typeof name === "string" && !!name.trim() && typeof text === "string" && text !== "";
}

export function isManifest(value: unknown): value is PluginManifest {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  if (
    m.apiVersion !== 1 ||
    typeof m.id !== "string" ||
    !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(m.id) ||
    typeof m.name !== "string" ||
    !m.name.trim() ||
    m.name.length > 120 ||
    !Array.isArray(m.permissions) ||
    m.permissions.length === 0
  )
    return false;
  const required = new Set<Permission>();
  if ("journalTemplate" in m) {
    if (typeof m.journalTemplate !== "string") return false;
    required.add("folder.journal.create");
  }
  for (const [field, { value, needs }] of Object.entries(fixedCapabilities)) {
    if (!(field in m)) continue;
    if (m[field] !== value) return false;
    for (const permission of needs) required.add(permission);
  }
  if ("exportFormat" in m) {
    if (!isPluginFormat(m.exportFormat)) return false;
    required.add("document.read");
  }
  if ("sidebar" in m) {
    if (!["tags", "properties", "graph", "tasks", "kanban"].includes(m.sidebar as string))
      return false;
    required.add("folder.read");
    if (m.sidebar === "kanban") required.add("folder.status.write");
  }
  if ("statistics" in m) {
    if (
      !Array.isArray(m.statistics) ||
      !m.statistics.length ||
      new Set(m.statistics).size !== m.statistics.length ||
      !m.statistics.every((metric) => metrics.has(metric))
    )
      return false;
    required.add("document.read");
  }
  if ("templates" in m) {
    if (
      !Array.isArray(m.templates) ||
      !m.templates.length ||
      !m.templates.every(isTemplate) ||
      new Set(m.templates.map((item) => item.name)).size !== m.templates.length
    )
      return false;
    required.add("document.write");
  }
  const permissions = m.permissions;
  return (
    permissions.length === required.size && [...required].every((p) => permissions.includes(p))
  );
}

function installed(id: string): Installation | null {
  try {
    const item = JSON.parse(localStorage.getItem(prefix + id) ?? "null");
    if (
      item &&
      isManifest(item.manifest) &&
      item.manifest.id === id &&
      typeof item.enabled === "boolean"
    ) {
      const { manifest, enabled } = item;
      if (Array.isArray(item.grants))
        return {
          manifest,
          enabled,
          grants: manifest.permissions.filter((p: Permission) => item.grants.includes(p)),
        };
      // Older packages had exactly one operation, controlled by a boolean grant.
      if (typeof item.granted === "boolean" && manifest.permissions.length === 1)
        return { manifest, enabled, grants: item.granted ? manifest.permissions : [] };
    }
  } catch {
    /* An unreadable installation has no capabilities. */
  }
  return null;
}

export function installations(): Installation[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .sort()
    .flatMap((key) => installed(key.slice(prefix.length)) ?? []);
}

function persist(item: Installation) {
  localStorage.setItem(prefix + item.manifest.id, JSON.stringify(item));
  window.dispatchEvent(new Event("mint-plugin-change"));
}

export function install(manifest: PluginManifest, granted: boolean) {
  if (!isManifest(manifest) || installed(manifest.id))
    throw new Error("Invalid or installed plugin");
  persist({ manifest, enabled: true, grants: granted ? manifest.permissions : [] });
}

export function addedPermissions(current: PluginManifest, next: PluginManifest) {
  return next.permissions.filter((p) => !current.permissions.includes(p));
}

export function update(manifest: PluginManifest, approved: readonly Permission[] = []) {
  const item = installed(manifest.id);
  if (!item || !isManifest(manifest)) throw new Error("Invalid plugin update");
  const added = addedPermissions(item.manifest, manifest);
  if (added.some((p) => !approved.includes(p)))
    throw new Error("Update requires permission review");
  const grants = manifest.permissions.filter((p) => item.grants.includes(p) || added.includes(p));
  persist({ manifest, enabled: item.enabled, grants });
}

export function change(
  id: string,
  change: { enabled: boolean } | { permission: Permission; granted: boolean },
) {
  const item = installed(id);
  if (!item) return;
  if ("enabled" in change) persist({ ...item, enabled: change.enabled });
  else {
    const grants = item.manifest.permissions.filter((p) =>
      p === change.permission ? change.granted : item.grants.includes(p),
    );
    persist({ ...item, grants });
  }
}

export function uninstall(id: string) {
  localStorage.removeItem(prefix + id);
  window.dispatchEvent(new Event("mint-plugin-change"));
}

/** The manifest of a plugin that is switched on and has all these permissions right now. */
function permitted(id: string, ...needed: Permission[]): PluginManifest | undefined {
  const item = installed(id);
  if (item?.enabled && needed.every((p) => item.grants.includes(p))) return item.manifest;
}

export function readStatistics(id: string, readDocument: () => WordCount | null) {
  const statistics = permitted(id, "document.read")?.statistics;
  if (!statistics) return { status: "denied" } as const;
  const counts = readDocument();
  if (!counts) return { status: "empty" } as const;
  return {
    status: "ok",
    rows: statistics.map((metric) => ({ metric, value: counts[metric] })),
  } as const;
}

/** Resolve the live grant and installed template again when the writer runs its command. */
export function insertTemplate(id: string, name: string, insert: (text: string) => boolean) {
  const template = permitted(id, "document.write")?.templates?.find((t) => t.name === name);
  if (!template) return "denied";
  return insert(template.text) ? "ok" : "empty";
}

export const canReadFolder = (id: string) => permitted(id, "folder.read")?.sidebar !== undefined;

export const canMoveCard = (id: string) =>
  permitted(id, "folder.read", "folder.status.write")?.sidebar === "kanban";

export const journalTemplate = (id: string) =>
  permitted(id, "folder.journal.create")?.journalTemplate;

export const canCite = (id: string) =>
  permitted(id, "zotero.read", "document.write")?.citation === "zotero";

export const canImportArchive = (id: string) =>
  permitted(id, "archive.import")?.importer === "notion";

export function activeExportFormats(items = installations()) {
  const formats = new Map<string, ReturnType<typeof codecFor> & { definition: PluginFormat }>();
  for (const { manifest, enabled, grants } of items) {
    const definition = manifest.exportFormat;
    if (!enabled || !grants.includes("document.read") || !definition) continue;
    const key = typeof definition === "string" ? definition : `plugin:${manifest.id}`;
    formats.set(key, { ...codecFor(definition), definition });
  }
  return formats;
}

export function canPresentSlides(items = installations()): boolean {
  return items.some(
    ({ enabled, grants, manifest }) =>
      enabled && grants.includes("document.read") && manifest.presentation === "slides",
  );
}
