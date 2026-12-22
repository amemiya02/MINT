import type { MintEditor, OutlineView } from "@mint/editor";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";

const empty: OutlineView = { headings: [], current: -1 };

/** The outline of a document: its headings, the current section highlighted; a click jumps to a heading. */
export function Outline({ editor }: { readonly editor: MintEditor | null }) {
  const t = useT();
  const [{ headings, current }, setOutline] = useState(empty);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    setOutline(empty);
    return editor?.watchOutline(setOutline);
  }, [editor]);

  // Keep the highlighted heading visible in a long outline.
  useEffect(() => {
    if (current < 0) return;
    list.current
      ?.querySelector<HTMLElement>("[aria-current=location]")
      ?.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  const minLevel = Math.min(...headings.map((h) => h.level));

  return (
    <nav
      aria-label={t("outline.label")}
      className="mint-scroll min-h-0 flex-1 overflow-auto px-1 py-1"
    >
      {headings.length === 0 ? (
        <p className="mint-hint px-2 py-1">{t("outline.empty")}</p>
      ) : (
        <ul ref={list}>
          {headings.map((heading, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: headings have no identity but their place.
            <li key={index}>
              <a
                href={`#outline-${index}`}
                aria-current={index === current ? "location" : undefined}
                title={heading.text}
                onClick={(event) => {
                  event.preventDefault();
                  editor?.goToHeading(index);
                }}
                className={[
                  "mint-list-item block truncate leading-[22px]",
                  "aria-[current=location]:bg-(--mint-accent-soft) aria-[current=location]:font-medium",
                  "aria-[current=location]:text-(--mint-fg) aria-[current=location]:before:absolute aria-[current=location]:before:top-1 aria-[current=location]:before:bottom-1 aria-[current=location]:before:left-0 aria-[current=location]:before:w-[2px] aria-[current=location]:before:rounded-full aria-[current=location]:before:bg-(--mint-accent)",
                  heading.level > minLevel ? "text-(--mint-muted)" : "font-medium",
                ].join(" ")}
                style={{ paddingLeft: `${(heading.level - minLevel) * 12 + 8}px` }}
              >
                {heading.text || " "}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
