import type { MintEditor } from "@mint/editor";
import { useCallback, useSyncExternalStore } from "react";

/** The document's live text, for views that compare suggestions with it. */
export function useDraft(editor: MintEditor) {
  const subscribe = useCallback(
    (changed: () => void) =>
      editor.subscribe(({ type }) => {
        if (type === "change") changed();
      }),
    [editor],
  );
  return useSyncExternalStore(subscribe, () => editor.getText());
}
