import { type DocumentLink, documentFragment, renderLinkPreview } from "@mint/editor";
import { useEffect, useRef, useState } from "react";
import { documentImageUrl } from "../assets/image-host.ts";
import type { FolderIndex } from "../folder/folder-index.ts";
import { resolveDocumentLink } from "../folder/wikilinks.ts";
import { useT } from "../i18n/index.ts";
import { isAbsolutePath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { useDialect } from "../settings/useDialect.ts";
import { useTabStore } from "../tabs/context.ts";
import { tabName } from "../tabs/tab-name.ts";
import type { Tab } from "../tabs/tab-store.ts";
import { Button } from "../ui/controls.tsx";
import { useModalDialog } from "./useModalDialog.ts";

export function LinkPreview({
  source,
  wikilinkIndex,
  link,
  platform,
  onClose,
}: {
  readonly source: Tab;
  readonly wikilinkIndex: FolderIndex | null;
  readonly link: DocumentLink;
  readonly platform: Platform;
  readonly onClose: () => void;
}) {
  const t = useT();
  const store = useTabStore();
  const dialect = useDialect();
  const { close, props } = useModalDialog(onClose);
  const article = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<{ path: string | null } | { error: string } | null>(null);
  const ready = status && "path" in status ? status : null;
  const label = link.path || tabName(t, source);
  const name = ready?.path ?? label;

  useEffect(() => {
    let current = true;
    setStatus(null);
    let displayPath = label;
    async function load() {
      const target = await resolveDocumentLink(wikilinkIndex, source.path, link, t);
      if (!current) return;
      if ("error" in target) {
        setStatus(target);
        return;
      }
      const { path } = target;
      displayPath = path ?? label;
      const tab = link.path ? store.getState().tabs.find((tab) => tab.path === path) : source;
      let text: string;
      if (tab) text = store.getText(tab.id) ?? tab.text;
      else if (path && isAbsolutePath(path)) text = await platform.readTextFile(path);
      else {
        setStatus({ error: t("preview.saveFirst", { path: link.path }) });
        return;
      }
      if (!current) return;
      const rendered = renderLinkPreview(text, dialect, link.fragment);
      if ("error" in rendered) {
        setStatus({ error: t(`error.${rendered.error}`, { fragment: rendered.fragment }) });
        return;
      }
      const content = documentFragment(rendered.html, (image) =>
        documentImageUrl(platform, path, image),
      );
      // A preview is a reading surface. Links in it must not navigate the app's webview.
      for (const anchor of content.querySelectorAll("a[href]")) anchor.removeAttribute("href");
      article.current?.replaceChildren(content);
      setStatus(target);
    }
    void load().catch((error: unknown) => {
      if (current)
        setStatus({ error: t("error.open", { path: displayPath, reason: String(error) }) });
    });
    return () => {
      current = false;
    };
  }, [dialect, link, label, platform, source, store, t, wikilinkIndex]);

  return (
    <dialog
      {...props}
      aria-label={t("preview.title")}
      className="mint-dialog m-auto w-[min(38rem,calc(100%-2rem))] overflow-hidden p-0"
    >
      <header className="flex items-center justify-between gap-4 border-b border-(--mint-line) py-2 ps-4 pe-2.5 text-[13px] font-medium">
        <span className="truncate" title={name}>
          {label}
          {link.fragment && `#${link.fragment}`}
        </span>
        <div className="flex shrink-0 gap-1">
          <Button className="mint-btn-ghost mint-btn-sm" onClick={close}>
            {t("preview.close")}
          </Button>
          <Button
            disabled={!ready}
            className="mint-btn-sm"
            onClick={() => {
              if (!ready) return;
              close();
              store.openInOtherPane(source.id, { path: ready.path, fragment: link.fragment });
            }}
          >
            {t("command.view.openInOtherPane")}
          </Button>
        </div>
      </header>
      <section
        aria-label={name}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard readers scroll long previews here.
        tabIndex={0}
        className="max-h-[60vh] overflow-auto px-5 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--mint-accent)"
      >
        {!status && (
          <p role="status" className="mint-working">
            {t("preview.loading")}
          </p>
        )}
        {status && "error" in status && (
          <p role="alert" className="mint-notice mint-notice-error">
            {status.error}
          </p>
        )}
        <article hidden={!ready} ref={article} className="mint-document mint-link-preview" />
      </section>
    </dialog>
  );
}
