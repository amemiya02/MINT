import { useState } from "react";
import { reasonOf } from "../errors.ts";
import { type Translate, useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Icon } from "../ui/Icon.tsx";
import { canImportArchive } from "./host.ts";
import type { importNotion } from "./notion-import.ts";

/** The importer words its own failures (see `NotionImportError`); anything else gets a generic notice. */
function failureText(error: unknown, t: Translate) {
  if (error instanceof Error && error.name === "NotionImportError") return error.message;
  return t("notion.failed", { reason: reasonOf(error) });
}

interface Props {
  id: string;
  platform: Platform;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onOpenFolder: (folder: string) => Promise<void>;
}

export function NotionImport({ id, platform, busy, setBusy, onOpenFolder }: Props) {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof importNotion>> | null>(null);
  const [error, setError] = useState("");
  async function run() {
    if (!file || !canImportArchive(id)) return;
    setBusy(true);
    setError("");
    try {
      const parent = await platform.showOpenFolderDialog({ title: t("notion.destination") });
      if (!parent) return;
      const { importNotion } = await import("./notion-import.ts");
      setResult(await importNotion(platform, id, file, parent, name, t));
    } catch (e) {
      setError(failureText(e, t));
    } finally {
      setBusy(false);
    }
  }
  if (!canImportArchive(id))
    return (
      <p role="alert" className="mint-notice mint-notice-error">
        {t("notion.denied")}
      </p>
    );
  if (result)
    return (
      <>
        <p role="status" className="mint-notice flex items-start gap-2">
          <Icon name="check" size={14} className="mt-0.5 shrink-0 text-(--mint-success-fg)" />
          <span className="min-w-0">{t("notion.complete", { path: result.destination })}</span>
        </p>
        {result.issues.length > 0 && (
          <section className="mint-notice mint-notice-warn">
            <h3 className="mb-1 font-medium">{t("notion.report", { name: result.report })}</h3>
            <ul className="mint-scroll flex max-h-52 flex-col gap-1 overflow-auto break-words">
              {result.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </section>
        )}
        <button
          type="button"
          className="mint-btn mint-btn-primary self-end"
          onClick={() => void onOpenFolder(result.destination)}
        >
          <Icon name="folder" size={14} />
          {t("notion.open")}
        </button>
      </>
    );
  return (
    <>
      <button
        type="button"
        className="mint-btn self-start"
        disabled={busy}
        onClick={async () => {
          try {
            const archive = await platform.pickFile(".zip,application/zip");
            if (!archive) return;
            setFile(archive);
            setName(archive.name.replace(/\.zip$/i, ""));
            setError("");
          } catch (e) {
            setError(failureText(e, t));
          }
        }}
      >
        <Icon name="file" size={14} />
        {t("notion.archive")}
      </button>
      {file && (
        <span className="mint-chip self-start">
          <span className="min-w-0 break-all">{file.name}</span>
        </span>
      )}
      <label className="mint-label grid gap-1.5">
        {t("notion.folder")}
        <input
          className="mint-field font-normal"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button
        type="button"
        disabled={busy || !file || !name.trim()}
        className="mint-btn mint-btn-primary self-end"
        onClick={() => void run()}
      >
        {busy && <span className="mint-spinner" />}
        {t(busy ? "notion.busy" : "notion.submit")}
      </button>
      {error && (
        <p role="alert" className="mint-notice mint-notice-error">
          {error}
        </p>
      )}
    </>
  );
}
