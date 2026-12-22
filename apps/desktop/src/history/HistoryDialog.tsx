import type { MintEditor } from "@mint/editor";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { baseName } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { DocumentDiff } from "../tabs/DocumentDiff.tsx";
import { Button, CloseButton } from "../ui/controls.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";

interface Props {
  readonly editor: MintEditor | null;
  readonly path: string;
  readonly platform: Platform;
  readonly onClose: () => void;
}

export function HistoryDialog({ path, platform, editor, onClose }: Props) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [versions, setVersions] = useState<number[] | null>(null);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [result, setResult] = useState<{ before: string; after: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    const load = async () => {
      const ids = await platform.listVersions(path);
      const newest = ids.at(-1) ?? 0;
      // One version that cannot be read is no reason to hide the others.
      const saved = newest && (await platform.readVersion(path, newest).catch(() => null));
      // The draft is compared with the last version that differs from it.
      return { ids, from: (saved === editor?.getText() && ids.at(-2)) || newest };
    };
    load().then(
      ({ ids, from }) => {
        if (!current) return;
        setVersions(ids);
        setFrom(from);
      },
      (e: unknown) => {
        if (current) setError(String(e));
      },
    );
    return () => {
      current = false;
    };
  }, [path, platform, editor]);

  useEffect(() => {
    if (!from || !editor) return;
    let current = true;
    setResult(null);
    setError("");
    Promise.all([
      platform.readVersion(path, from),
      to ? platform.readVersion(path, to) : editor.getText(),
    ]).then(
      ([before, after]) => {
        if (current) setResult({ before, after });
      },
      (e: unknown) => {
        if (current) setError(String(e));
      },
    );
    return () => {
      current = false;
    };
  }, [path, platform, from, to, editor]);

  function applyRestore(next: string) {
    if (!props.ref.current?.open) return;
    if (!result || !editor || editor.getText() !== result.after) {
      setError(t("history.stale"));
      return;
    }
    editor.replaceText(next);
    close();
  }

  async function restoreVersion() {
    if (!result || !editor || saving) return;
    if (editor.getText() !== result.after) {
      setError(t("history.stale"));
      return;
    }
    setSaving(true);
    try {
      await platform.recordVersion(path, result.after);
      applyRestore(result.before);
    } catch (e) {
      setError(t("history.backupFailed", { reason: String(e) }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      {...props}
      aria-label={t("command.file.history")}
      className="mint-dialog mint-scroll m-auto max-h-[85vh] w-[min(42rem,95vw)] overflow-auto p-0"
    >
      <header className="sticky top-0 z-10 flex items-center gap-1 bg-(--mint-raised) py-2.5 ps-5 pe-2.5">
        <h2 className="mint-dialog-title me-auto min-w-0 break-words">
          {t("command.file.history")} · {baseName(path)}
        </h2>
        <CloseButton onClick={close} />
      </header>
      <div className="px-5 pb-5">
        {versions?.length === 0 && (
          <p className="py-8 text-center text-(--mint-muted)">{t("history.empty")}</p>
        )}
        {!!versions?.length && (
          <div className="mt-1 mb-4 flex flex-wrap gap-4">
            {(["from", "to"] as const).map((side) => (
              <label key={side} className="mint-label flex flex-col gap-1">
                {t(side === "from" ? "history.from" : "history.to")}
                <select
                  disabled={saving}
                  className="mint-field"
                  value={side === "from" ? from : to}
                  onChange={(e) => (side === "from" ? setFrom : setTo)(Number(e.target.value))}
                >
                  {versions.map((id, i) => (
                    <option key={id} value={id}>
                      {t("history.version", {
                        number: String(i + 1),
                        time: new Date(id).toLocaleString(),
                      })}
                    </option>
                  ))}
                  {side === "to" && <option value={0}>{t("history.current")}</option>}
                </select>
              </label>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="mint-notice mint-notice-error my-3">
            {error}
          </p>
        )}
        {result && <DocumentDiff {...result} onRestore={to || saving ? undefined : applyRestore} />}
        {result && !to && result.before !== result.after && (
          <Button
            className="mint-btn-primary mt-4"
            disabled={saving}
            onClick={() => void restoreVersion()}
          >
            {t("history.restoreVersion")}
          </Button>
        )}
      </div>
    </dialog>
  );
}
