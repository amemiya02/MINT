import { Fragment, useMemo } from "react";
import { useT } from "../i18n/index.ts";
import { Button } from "../ui/controls.tsx";
import { compareLines, type DiffLine, diffLines, rawLines } from "./line-diff.ts";

/** Offsets in the draft and the exact historical bytes for each consecutive change. */
function restoreRanges(lines: DiffLine[]) {
  const ranges = new Map<number, { from: number; to: number; original: string }>();
  let offset = 0;
  let from = 0;
  let original = "";
  for (const [i, line] of lines.entries()) {
    if (line.kind !== "removed") offset += line.text.length;
    if (line.kind === "removed") original += line.text;
    if (line.kind === "same") from = offset;
    else if (!lines[i + 1] || lines[i + 1]?.kind === "same") {
      ranges.set(i, { from, to: offset, original });
      original = "";
      from = offset;
    }
  }
  return ranges;
}

export function DocumentDiff({
  before,
  after,
  onRestore,
}: {
  readonly before: string;
  readonly after: string;
  readonly onRestore?: ((text: string) => void) | undefined;
}) {
  const t = useT();
  const editable = !!onRestore;
  const { lines, ranges } = useMemo(() => {
    if (!editable) return { lines: diffLines(before, after), ranges: null };
    const lines = compareLines(rawLines(before), rawLines(after));
    return { lines, ranges: restoreRanges(lines) };
  }, [before, after, editable]);
  return (
    <pre className="mint-scroll min-h-0 flex-auto overflow-auto px-5 py-3 font-(family-name:--mint-font-editor)">
      {lines.map((line, i) => {
        const text = line.text.replace(/[\r\n]+$/, "");
        const range = ranges?.get(i);
        return (
          <Fragment key={String(i)}>
            {line.kind === "removed" ? (
              <del className="mint-diff-side mint-diff-removed block rounded-none py-0 no-underline">{`- ${text}`}</del>
            ) : line.kind === "added" ? (
              <ins className="mint-diff-side mint-diff-added block rounded-none py-0 no-underline">{`+ ${text}`}</ins>
            ) : (
              <span className="mint-diff-side block py-0">{`  ${text}`}</span>
            )}
            {range && (
              <Button
                className="mint-btn-sm my-1 flex w-fit font-(family-name:--mint-font-ui)"
                onClick={() =>
                  onRestore?.(after.slice(0, range.from) + range.original + after.slice(range.to))
                }
              >
                {t("history.restoreChange")}
              </Button>
            )}
          </Fragment>
        );
      })}
    </pre>
  );
}
