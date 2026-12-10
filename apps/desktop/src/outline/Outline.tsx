import type { MintEditor, OutlineHeading } from "@mint/editor";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";

/** Index of the heading whose section contains `position`, or -1 before the first heading. */
export function sectionAt(headings: readonly OutlineHeading[], position: number): number {
  let index = -1;
  headings.forEach((heading, i) => {
    if (heading.from <= position) index = i;
  });
  return index;
}

/**
 * Where the reader is: the cursor while it is on screen, otherwise the top of
 * the editor (the user scrolled away from the cursor).
 */
function readingPosition(editor: MintEditor): number {
  const { head } = editor.getSelection();
  const { from, to } = editor.getVisibleRange();
  return head >= from && head <= to ? head : from;
}

/** The outline of a document: its headings, the current section highlighted; a click jumps to a heading. */
export function Outline({ editor }: { readonly editor: MintEditor | null }) {
  const t = useT();
  const [headings, setHeadings] = useState<readonly OutlineHeading[]>([]);
  const [current, setCurrent] = useState(-1);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!editor) {
      setHeadings([]);
      setCurrent(-1);
      return;
    }
    let latest = editor.getOutline();
    const update = (position: number) => setCurrent(sectionAt(latest, position));
    setHeadings(latest);
    update(readingPosition(editor));
    return editor.subscribe((event) => {
      if (event.type === "outline") {
        latest = editor.getOutline();
        setHeadings(latest);
        update(readingPosition(editor));
      } else if (event.type === "selection") {
        update(editor.getSelection().head);
      } else if (event.type === "scroll") {
        update(readingPosition(editor));
      }
    });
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
            <li key={heading.from}>
              <a
                href={`#outline-${index}`}
                aria-current={index === current ? "location" : undefined}
                title={heading.text}
                onClick={(event) => {
                  event.preventDefault();
                  if (!editor) return;
                  editor.setSelection({ anchor: heading.from, scrollIntoView: "start" });
                  editor.focus();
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
