import type { MintEditor } from "@mint/editor";
import { type Dialect, renderHtml } from "@mint/markdown";
import { useState } from "react";
import { documentImageUrl } from "../assets/image-host.ts";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { canPresentSlides } from "./host.ts";

interface PresentationProps {
  editor: MintEditor | null;
  dialect: Dialect;
  platform: Platform;
  path: string | null;
}

function slidePages(html: string, platform: Platform, path: string | null) {
  const documentBody = document.createElement("template");
  documentBody.innerHTML = html;
  for (const image of documentBody.content.querySelectorAll("img[src]")) {
    const src = image.getAttribute("src") ?? "";
    if (/^(https?:|data:|\/\/)/i.test(src)) continue;
    let asset = src;
    try {
      asset = decodeURI(src);
    } catch {
      // A filename can contain a literal percent sign.
    }
    const url = documentImageUrl(platform, path, asset);
    if (url) image.setAttribute("src", url);
    else image.removeAttribute("src");
  }
  // Keep the presentation in the current window when a slide contains a link.
  for (const link of documentBody.content.querySelectorAll("a[href]")) link.removeAttribute("href");
  const pages: DocumentFragment[] = [document.createDocumentFragment()];
  for (const node of Array.from(documentBody.content.childNodes)) {
    if (node.nodeName === "HR") pages.push(document.createDocumentFragment());
    else pages[pages.length - 1]?.append(node);
  }
  return pages;
}

/** The deck's pager stays focusable at either end, so it dims by `aria-disabled`. */
const pager =
  "mint-btn aria-disabled:cursor-default aria-disabled:opacity-45 aria-disabled:hover:bg-transparent";

export function PresentationEntry({ editor, dialect, platform, path }: PresentationProps) {
  const t = useT();
  const [deck, setDeck] = useState<{
    pages: DocumentFragment[];
    restoreScroll: () => void;
  } | null>(null);
  // A status bar entry (beside the other plugin readouts), not a bar of its own.
  return (
    <>
      <button
        type="button"
        className="mint-statusbar-btn mint-statusbar-icon"
        title={t("slides.present")}
        disabled={!editor}
        onClick={() => {
          if (!editor || !canPresentSlides()) return;
          setDeck({
            restoreScroll: editor.captureScrollPosition(),
            pages: slidePages(renderHtml(editor.getText(), dialect), platform, path),
          });
        }}
      >
        <Icon name="slides" size={14} />
        <span className="sr-only">{t("slides.present")}</span>
      </button>
      {deck && (
        <Presentation
          pages={deck.pages}
          onClose={() => {
            setDeck(null);
            editor?.focus();
            deck.restoreScroll();
          }}
        />
      )}
    </>
  );
}

function Presentation({ pages, onClose }: { pages: DocumentFragment[]; onClose: () => void }) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const [index, setIndex] = useState(0);
  function pageBy(delta: number) {
    setIndex((i) => Math.max(0, Math.min(pages.length - 1, i + delta)));
  }
  return (
    <dialog
      {...props}
      aria-label={t("slides.name")}
      className="m-0 h-full max-h-none w-full max-w-none bg-(--mint-bg) text-(--mint-fg) open:flex open:flex-col"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowRight" || event.key === "PageDown") pageBy(1);
        else if (event.key === "ArrowLeft" || event.key === "PageUp") pageBy(-1);
        else return;
        event.preventDefault();
      }}
    >
      <article
        key={index}
        className="mint-link-preview min-h-0 flex-1 overflow-auto px-[8vw] py-[8vh] text-[clamp(1.25rem,3vw,2.75rem)]!"
        ref={(element) => {
          const page = pages[index];
          if (element && page) element.replaceChildren(page.cloneNode(true));
        }}
      />
      <footer className="flex items-center justify-center gap-2 border-t border-(--mint-line) bg-(--mint-surface) px-4 py-2">
        <button
          type="button"
          className={pager}
          aria-disabled={index === 0}
          onClick={() => pageBy(-1)}
        >
          <Icon name="chevronRight" size={14} className="rotate-180" />
          {t("slides.previous")}
        </button>
        <span aria-live="polite" className="mint-hint min-w-24 text-center tabular-nums">
          {t("slides.progress", { current: String(index + 1), total: String(pages.length) })}
        </span>
        <button
          type="button"
          className={pager}
          aria-disabled={index === pages.length - 1}
          onClick={() => pageBy(1)}
        >
          {t("slides.next")}
          <Icon name="chevronRight" size={14} />
        </button>
        <Button className="mint-btn-ghost ms-3" onClick={close}>
          <Icon name="close" size={14} />
          {t("slides.exit")}
        </Button>
      </footer>
    </dialog>
  );
}
