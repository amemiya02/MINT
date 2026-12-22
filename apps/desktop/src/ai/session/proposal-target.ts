import type { MintEditor, TextRange } from "@mint/editor";
import type { ReviewRange } from "../writing-tasks.ts";
import { mapReviewRanges } from "./review-ranges.ts";

/** The text a request asks to change, and where its passages are once the reply arrives. */
export interface ProposalTarget {
  readonly text: string;
  readonly locate: (range: TextRange) => ReviewRange;
  readonly release?: () => void;
}

/** Follow a passage from the moment it is sent, so every request starts from the text on screen. */
export function passageTarget(editor: MintEditor, range: TextRange): ProposalTarget {
  const tracked = editor.trackRange(range);
  return {
    text: editor.getText().slice(range.from, range.to),
    locate(edit) {
      const part = tracked.trackSubrange(edit, { followReplacedEdges: true });
      const located = { ...part.current(), located: part.hasBoundaries() };
      part.release();
      return located;
    },
    release: tracked.release,
  };
}

/** Find text sent earlier, or from another view, by comparing it with the passage as it is now. */
export function comparedTarget(
  editor: MintEditor,
  text: string,
  passage?: () => ReviewRange,
): ProposalTarget {
  return {
    text,
    locate(edit) {
      const { from, to, located } = passage?.() ?? {
        from: 0,
        to: editor.getText().length,
        located: true,
      };
      const place = mapReviewRanges(text, editor.getText().slice(from, to)).range({
        ...edit,
        located,
      });
      return { from: from + place.from, to: from + place.to, located: place.located };
    },
  };
}
