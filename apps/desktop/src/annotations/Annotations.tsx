import type { Annotation, SharedDocument } from "@mint/editor";
import { Activity, useEffect, useState, useSyncExternalStore } from "react";
import { useStore } from "../ai/observable.ts";
import { useT } from "../i18n/index.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import { Button, Checkbox } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Excerpt } from "./AnnotationDialog.tsx";
import { AnnotationBatchForm, DocumentReviewForm } from "./AnnotationReview.tsx";
import {
  AnnotationBatchReview,
  type AnnotationReviewKind,
  DocumentReview,
  ReviewedDocument,
} from "./annotation-reviews.ts";
import { ReviewReport } from "./ReviewReport.tsx";

interface AnnotationPanelProps {
  readonly annotations: SharedDocument["annotations"];
  readonly documentId: number;
  readonly folder: string | null;
  readonly name: string;
  readonly store: TabStore;
  readonly visible: boolean;
  readonly settingsOpen: boolean;
  readonly reviewKind: AnnotationReviewKind | undefined;
  readonly onReview: (kind: AnnotationReviewKind) => void;
  readonly onSettings: () => void;
  readonly onClose: () => void;
  readonly onReveal: (item: Annotation) => void;
}

/** One document's annotations and their AI reviews. A review goes on while the panel is closed. */
export function AnnotationPanel(props: AnnotationPanelProps) {
  const { annotations, documentId, name, store, visible, onReview } = props;
  const t = useT();
  const [{ document, whole, batch }] = useState(() => {
    const document = new ReviewedDocument(store, documentId, annotations);
    return {
      document,
      whole: new DocumentReview(document),
      batch: new AnnotationBatchReview(document),
    };
  });
  useEffect(
    () => () => {
      whole.close();
      batch.close();
    },
    [whole, batch],
  );
  const { sent: wholeSent, findings } = useStore(whole, (state) => state);
  const { sent: batchSent, results } = useStore(batch, (state) => state);
  const reports = [
    {
      kind: "document",
      run: whole.run,
      sent: wholeSent,
      title: t("command.edit.reviewDocument"),
      material: t("writing.scope.document"),
      count: findings ?? 0,
    },
    {
      kind: "batch",
      run: batch.run,
      sent: batchSent,
      title: t("annotationReview.start"),
      material: t("command.view.annotations"),
      count: results?.filter(({ outcome }) => outcome.kind === "edit").length ?? 0,
    },
  ] as const;

  return (
    <>
      {reports.map(({ kind, ...report }) => (
        <ReviewReport
          key={kind}
          {...report}
          document={document}
          name={name}
          visible={visible}
          onReveal={() => {
            const tab = document.tab();
            if (tab) store.activate(tab.id);
            onReview(kind);
          }}
        />
      ))}
      {/* A hidden panel keeps what was chosen in it, but no longer follows the document. */}
      <Activity mode={visible ? "visible" : "hidden"}>
        <Panel {...props} document={document} whole={whole} batch={batch} />
      </Activity>
    </>
  );
}

const groups = {
  pending: (item: Annotation) => item.range && !item.resolved,
  resolved: (item: Annotation) => item.range && item.resolved,
  lost: (item: Annotation) => !item.range,
};

function Panel({
  annotations,
  document,
  whole,
  batch,
  folder,
  name,
  store,
  settingsOpen,
  reviewKind,
  onReview,
  onSettings,
  onClose,
  onReveal,
}: AnnotationPanelProps & {
  readonly document: ReviewedDocument;
  readonly whole: DocumentReview;
  readonly batch: AnnotationBatchReview;
}) {
  const t = useT();
  const items = useSyncExternalStore(annotations.subscribe, annotations.getSnapshot);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const unresolved = items.filter((item) => !item.resolved);
  // Another view of the document may take over when the shown one closes.
  useStore(store, () => document.tab()?.id);
  const editor = document.view()?.editor;
  const form = { document, folder, settingsOpen, onSettings };

  function include(id: string, included: boolean) {
    const next = new Set(excluded);
    if (included) next.delete(id);
    else next.add(id);
    setExcluded(next);
  }

  return (
    <aside
      aria-label={t("command.view.annotations")}
      className={`mint-scroll max-h-[40vh] min-w-0 overflow-auto border-t border-(--mint-line) p-3 text-[13px] md:max-h-none md:shrink-0 md:border-s md:border-t-0 ${reviewKind ? "md:w-96" : "md:w-72"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{t("command.view.annotations")}</h2>
        <button type="button" className="mint-icon-btn -me-1" onClick={onClose}>
          <Icon name="close" />
          <span className="sr-only">{t("annotations.close")}</span>
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {items.length > 0 && (
          <Button icon="textCursor" className="mint-btn-sm" onClick={() => onReview("batch")}>
            {t("annotationReview.start")}
          </Button>
        )}
        <Button className="mint-btn-sm" onClick={() => onReview("document")}>
          {t("command.edit.reviewDocument")}
        </Button>
      </div>
      {reviewKind === "document" && editor && (
        <DocumentReviewForm {...form} review={whole} name={name} editor={editor} />
      )}
      {reviewKind === "batch" && (
        <AnnotationBatchForm
          {...form}
          review={batch}
          items={unresolved.filter(({ id }) => !excluded.has(id))}
          unresolved={unresolved}
          onResolve={(id) => annotations.setResolved(id, true)}
        />
      )}
      {items.length === 0 && <p className="mint-hint mt-3">{t("annotations.empty")}</p>}
      {(["pending", "resolved", "lost"] as const).map((status) => {
        const group = items.filter(groups[status]);
        return (
          group.length > 0 && (
            <section key={status} aria-label={t(`annotations.${status}`)} className="mt-4">
              <h3 className="mint-group-title">{t(`annotations.${status}`)}</h3>
              <ul className="mt-1.5 space-y-1.5">
                {group.map((item) => (
                  <AnnotationCard
                    key={item.id}
                    item={item}
                    included={!excluded.has(item.id)}
                    onInclude={(included) => include(item.id, included)}
                    onReveal={() => onReveal(item)}
                    onResolve={(resolved) => annotations.setResolved(item.id, resolved)}
                  />
                ))}
              </ul>
            </section>
          )
        );
      })}
    </aside>
  );
}

function AnnotationCard({
  item,
  included,
  onInclude,
  onReveal,
  onResolve,
}: {
  readonly item: Annotation;
  readonly included: boolean;
  readonly onInclude: (included: boolean) => void;
  readonly onReveal: () => void;
  readonly onResolve: (resolved: boolean) => void;
}) {
  const t = useT();
  return (
    <li className="mint-card space-y-2 p-2.5">
      <Excerpt target={item} />
      <p className="leading-relaxed wrap-anywhere whitespace-pre-wrap">{item.note}</p>
      {!item.resolved && (
        <Checkbox
          className="mint-hint"
          aria-label={t("annotationReview.select", { note: item.note })}
          checked={included}
          onChange={onInclude}
          label={t("annotationReview.include")}
        />
      )}
      {item.range && (
        <div className="-ms-1.5 flex flex-wrap gap-1">
          <Button icon="locate" className="mint-btn-ghost mint-btn-sm" onClick={onReveal}>
            {t("annotations.reveal")}
          </Button>
          <Button
            icon={item.resolved ? "undo" : "check"}
            className="mint-btn-ghost mint-btn-sm"
            onClick={() => onResolve(!item.resolved)}
          >
            {t(item.resolved ? "annotations.reopen" : "annotations.resolve")}
          </Button>
        </div>
      )}
    </li>
  );
}
