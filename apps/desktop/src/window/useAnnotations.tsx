import { useEffect, useState } from "react";
import { AnnotationPanel } from "../annotations/Annotations.tsx";
import type { AnnotationReviewKind } from "../annotations/annotation-reviews.ts";
import { createAnnotationStorage } from "../annotations/annotation-storage.ts";
import { reasonOf } from "../errors.ts";
import { useT } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { tabName } from "../tabs/tab-name.ts";
import type { Tab, TabStore } from "../tabs/tab-store.ts";

/** The annotation panel of a window and the storage of its documents' annotations. */
export function useAnnotations(platform: Platform, store: TabStore) {
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<{ path: string; reason: string } | null>(null);
  const [storage] = useState(() =>
    createAnnotationStorage(platform, store, (path, error) =>
      setFailure({ path, reason: reasonOf(error) }),
    ),
  );
  useEffect(() => storage.start(), [storage]);
  /** What AI review each document's panel shows. */
  const [reviews, setReviews] = useState<ReadonlyMap<number, AnnotationReviewKind>>(
    () => new Map(),
  );
  return {
    open,
    setOpen,
    failure,
    dismissFailure: () => setFailure(null),
    storage,
    reviews,
    review(documentId: number, kind: AnnotationReviewKind) {
      setOpen(true);
      setReviews((previous) => new Map(previous).set(documentId, kind));
    },
  };
}

export type Annotations = ReturnType<typeof useAnnotations>;

interface AnnotationPanelsProps {
  readonly annotations: Annotations;
  readonly store: TabStore;
  readonly tabs: readonly Tab[];
  readonly active: Tab | null;
  readonly folder: string | null;
  readonly settingsOpen: boolean;
  readonly openSettings: () => void;
}

/**
 * The panel of the active document. The panels of other documents stay mounted
 * once they have been shown, because a review may still be running in them.
 */
export function AnnotationPanels(props: AnnotationPanelsProps) {
  const { annotations, store, tabs, active, folder } = props;
  const t = useT();
  const shownId = annotations.open ? active?.documentId : undefined;
  const [mounted, setMounted] = useState<ReadonlySet<number>>(() => new Set());
  if (shownId !== undefined && !mounted.has(shownId)) setMounted(new Set([...mounted, shownId]));
  const documents = new Map([...tabs].reverse().map((tab) => [tab.documentId, tab]));
  return (
    <>
      {[...mounted].map((documentId) => {
        const tab = documents.get(documentId);
        if (!tab) return null;
        return (
          <AnnotationPanel
            key={documentId}
            annotations={tab.document.annotations}
            documentId={documentId}
            folder={folder}
            name={tabName(t, tab)}
            store={store}
            settingsOpen={props.settingsOpen}
            reviewKind={annotations.reviews.get(documentId)}
            onReview={(kind) => annotations.review(documentId, kind)}
            visible={documentId === shownId}
            onSettings={props.openSettings}
            onClose={() => {
              annotations.setOpen(false);
              if (active) store.editor(active.id)?.focus();
            }}
            onReveal={(item) => {
              if (active) store.editor(active.id)?.revealAnnotation(item);
            }}
          />
        );
      })}
    </>
  );
}
