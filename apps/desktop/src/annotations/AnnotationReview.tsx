import type { Annotation, MintEditor } from "@mint/editor";
import { type ReactNode, useState } from "react";
import { AgentAccessNotice } from "../ai/AgentAccessNotice.tsx";
import { ConnectionSetup } from "../ai/ConnectionSetup.tsx";
import { Disclosure } from "../ai/Disclosure.tsx";
import { useStore } from "../ai/observable.ts";
import { ProposedSelectionEdit } from "../ai/ProposedSelectionEdit.tsx";
import { useDraft } from "../ai/panel/useDraft.ts";
import { RecipientOptions } from "../ai/RecipientOptions.tsx";
import { RunProblem } from "../ai/RunProblem.tsx";
import type { WritingRun } from "../ai/session/writing-run.ts";
import { useWritingRecipients } from "../ai/useWritingRecipients.tsx";
import {
  useWritingCallLimit,
  WritingCallPlan,
  WritingReportedUsage,
} from "../ai/WritingCallLimit.tsx";
import { useWritingPreferences, WritingPreferences } from "../ai/WritingPreferences.tsx";
import { StopWritingButton } from "../ai/WritingRunControls.tsx";
import { writingAttemptBusy } from "../ai/writing-attempt.ts";
import { writingConnectionChoice } from "../ai/writing-connection-choice.ts";
import { writingPreferenceFolder } from "../ai/writing-preferences.ts";
import {
  effectiveWritingRecipient,
  writingRecipientLabel,
  writingRecipientReach,
} from "../ai/writing-recipients.ts";
import type { WritingRequest } from "../ai/writing-sender.ts";
import { type WritingAction, writingActions } from "../ai/writing-skills.ts";
import { useT } from "../i18n/index.ts";
import { useSettings } from "../settings/useSettings.ts";
import { Button, Checkbox, ErrorNotice, Select, Working } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { AnnotationResult } from "./annotation-review.ts";
import type {
  AnnotationBatchReview,
  DocumentReview,
  ReviewedDocument,
  ReviewSend,
} from "./annotation-reviews.ts";

interface ReviewFormProps {
  readonly document: ReviewedDocument;
  readonly folder: string | null;
  readonly settingsOpen: boolean;
  readonly onSettings: () => void;
}

/** Ask for a review of the whole document. The findings join the annotations below the form. */
export function DocumentReviewForm({
  review,
  name,
  editor,
  ...form
}: ReviewFormProps & {
  readonly review: DocumentReview;
  readonly name: string;
  readonly editor: MintEditor;
}) {
  const t = useT();
  const findings = useStore(review, (state) => state.findings);
  const text = useDraft(editor).replace(/^\uFEFF/, "");
  return (
    <ReviewForm
      {...form}
      run={review.run}
      reads="document"
      action="comment"
      scope={t("writing.scope.document")}
      material={name}
      details={t("annotationReview.documentContext", { name })}
      request={{ selectedText: text }}
      problem={text.trim() ? undefined : t("annotationReview.emptyDocument")}
      onSend={(send) => void review.send(send)}
    >
      {findings !== null && (
        <p role="status" className="mint-notice">
          {findings === 0
            ? t("annotationReview.noFindings")
            : t("annotationReview.findings", { count: String(findings) })}
        </p>
      )}
    </ReviewForm>
  );
}

/** Ask about the chosen annotations. Each gets a reply, a proposed edit or a question back. */
export function AnnotationBatchForm({
  review,
  items,
  unresolved,
  onResolve,
  ...form
}: ReviewFormProps & {
  readonly review: AnnotationBatchReview;
  readonly items: readonly Annotation[];
  readonly unresolved: readonly Annotation[];
  readonly onResolve: (id: string) => void;
}) {
  const t = useT();
  const [action, setAction] = useState<WritingAction>("preview");
  const { applying } = useStore(review, (state) => state);
  const scope = t("annotationReview.scope", { count: String(items.length) });
  return (
    <ReviewForm
      {...form}
      run={review.run}
      reads="annotations"
      action={action}
      onAction={setAction}
      scope={scope}
      material={scope}
      details={t("annotationReview.context", { scope })}
      request={{
        taskContext: {
          materials: items.map(({ id, excerpt, note }) => ({ name: id, text: excerpt + note })),
        },
      }}
      disabled={applying || !items.length}
      onSend={(send) => void review.send(items, action, send)}
    >
      <BatchResults review={review} unresolved={unresolved} onResolve={onResolve} />
    </ReviewForm>
  );
}

/** What a review sends to whom: the choices first, then one line that opens to all of it. */
function ReviewForm({
  document,
  folder,
  settingsOpen,
  onSettings,
  run,
  reads,
  action,
  onAction,
  scope,
  material,
  details,
  request,
  problem,
  disabled = false,
  onSend,
  children,
}: ReviewFormProps & {
  readonly run: WritingRun;
  readonly reads: "document" | "annotations";
  readonly action: WritingAction;
  readonly onAction?: (action: WritingAction) => void;
  readonly scope: string;
  readonly material: string;
  readonly details: string;
  readonly request: Pick<WritingRequest, "selectedText" | "taskContext">;
  /** Why there is nothing to send. */
  readonly problem?: string;
  readonly disabled?: boolean;
  readonly onSend: (send: ReviewSend) => void;
  readonly children: ReactNode;
}) {
  const t = useT();
  const { settings } = useSettings();
  const state = useStore(run, (value) => value);
  const busy = writingAttemptBusy(state.status);
  // Reading a whole document never needs an agent that can change files.
  const { recipients, loading, loadFailed } = useWritingRecipients(
    settingsOpen,
    reads === "document" ? "readOnly" : undefined,
  );
  const available = recipients.filter(
    (item) => reads !== "document" || item.kind === "model" || item.access === "readOnly",
  );
  const [recipientId, setRecipientId] = useState("");
  const choice = recipientId || writingConnectionChoice(settings, "reviewWritingConnection");
  const recipient = recipientId
    ? available.find(({ id }) => id === recipientId)
    : effectiveWritingRecipient(available, choice);
  const label = recipient && writingRecipientLabel(t, recipient);
  const path = useStore(document.store, () => document.tab()?.path ?? null);
  const preferences = useWritingPreferences(writingPreferenceFolder(folder, path));
  const callLimit = useWritingCallLimit();
  const canSend =
    !!recipient &&
    !problem &&
    !disabled &&
    !busy &&
    !loading &&
    preferences.available &&
    !callLimit.invalid;

  if (!loading && !available.length)
    return (
      <Section>
        <ConnectionSetup loadFailed={loadFailed} onSettings={onSettings} />
        {reads === "document" && (
          <p className="mint-hint">{t("annotationReview.documentConnection")}</p>
        )}
        {children}
      </Section>
    );

  // The button reads "Send"; its accessible name and tooltip spell out what goes where.
  const submitLabel = label
    ? t("writing.sendAuthorized", { action: t(`writing.${action}`), scope, recipient: label })
    : t("writing.send");
  return (
    <Section>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSend || !recipient || !label) return;
          onSend({
            recipient,
            label,
            preferences: preferences.request,
            callLimit: callLimit.limit,
          });
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-2">
          {onAction && (
            <Select
              label={t("writing.action")}
              value={action}
              onChange={(value) => onAction(value as WritingAction)}
            >
              {writingActions.map((value) => (
                <option key={value} value={value}>
                  {t(`writing.${value}`)}
                </option>
              ))}
            </Select>
          )}
          <Select
            label={t("writing.recipient")}
            value={recipient?.id ?? ""}
            disabled={loading}
            title={label}
            onChange={setRecipientId}
          >
            <RecipientOptions
              recipients={available}
              missing={!recipient && { loading, unavailable: !!choice }}
            />
          </Select>
          {recipient && (
            <Disclosure
              className="text-[12.5px]"
              needed={preferences.loadFailed || callLimit.invalid}
              title={label}
              summary={t("writing.sends", {
                material: [
                  material,
                  ...(preferences.request ? [t("writing.sends.preferences")] : []),
                ].join(" · "),
                recipient: writingRecipientReach(t, recipient),
              })}
            >
              <p className="mint-hint">{details}</p>
              {recipient.kind === "agent" && (
                <AgentAccessNotice access={recipient.access} compact />
              )}
              <WritingCallPlan requests={[request]} limit={callLimit} fixed />
              <WritingPreferences preferences={preferences} />
            </Disclosure>
          )}
          {loadFailed && <ErrorNotice message="writing.connectionsFailed" />}
          {problem && <p className="mint-hint">{problem}</p>}
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="submit"
              aria-label={submitLabel}
              title={submitLabel}
              className="mint-btn-primary max-w-full shrink"
              disabled={!canSend}
            >
              <Icon name="arrowUp" size={14} className="shrink-0" />
              {t("writing.send")}
            </Button>
            <Button className="mint-btn-ghost" onClick={onSettings}>
              {t("writing.manage")}
            </Button>
          </div>
        </fieldset>
        {busy ? (
          <>
            <Working message="annotationReview.working" />
            <StopWritingButton onStop={() => run.stop()} />
          </>
        ) : (
          <WritingReportedUsage usage={state.usage} />
        )}
        <RunProblem state={state} />
      </form>
      {children}
    </Section>
  );
}

function Section({ children }: { readonly children: ReactNode }) {
  return <div className="mt-3 space-y-3 border-t border-(--mint-line) pt-3">{children}</div>;
}

function BatchResults({
  review,
  unresolved,
  onResolve,
}: {
  readonly review: AnnotationBatchReview;
  readonly unresolved: readonly Annotation[];
  readonly onResolve: (id: string) => void;
}) {
  const t = useT();
  const { results, action, blocked, applying } = useStore(review, (state) => state);
  const [source, setSource] = useState(false);
  if (!results) return null;
  const applied = results.filter(
    ({ outcome }) => outcome.kind === "edit" && outcome.status === "applied",
  ).length;
  return (
    <section aria-label={t("annotationReview.results")} className="space-y-2">
      <h3 className="font-medium">{t("annotationReview.results")}</h3>
      {action === "direct" && (
        <p role="status" className="mint-badge mint-badge-success w-fit">
          {applied === 1
            ? t("annotationReview.appliedOne")
            : t("annotationReview.applied", { count: String(applied) })}
        </p>
      )}
      {results.some(({ outcome }) => outcome.kind === "edit") && (
        <Checkbox
          className="mint-hint"
          checked={source}
          onChange={setSource}
          label={t("writing.edit.source")}
        />
      )}
      <ol>
        {results.map((item, index) => (
          <li key={item.sent.id} className="space-y-1.5 border-t border-(--mint-line) py-2.5">
            <blockquote className="border-s-2 border-(--mint-accent) ps-2.5 wrap-anywhere whitespace-pre-wrap text-(--mint-muted)">
              {item.sent.excerpt || t("annotations.emptyCell")}
            </blockquote>
            <p className="whitespace-pre-wrap wrap-anywhere">{item.sent.note}</p>
            <Outcome
              item={item}
              label={t("writing.edit.position", {
                index: String(index + 1),
                total: String(results.length),
              })}
              source={source}
              blocked={blocked[item.sent.id]}
              busy={applying}
              onResolve={
                unresolved.some(({ id }) => id === item.sent.id)
                  ? () => onResolve(item.sent.id)
                  : undefined
              }
              onApply={() => void review.apply(item)}
              onDiscard={() => review.discard(item)}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

function Outcome({
  item: { sent, range, outcome },
  label,
  source,
  blocked,
  busy,
  onResolve,
  onApply,
  onDiscard,
}: {
  readonly item: AnnotationResult;
  readonly label: string;
  readonly source: boolean;
  readonly blocked: "disk" | "boundaries" | undefined;
  readonly busy: boolean;
  /** Absent once the annotation is resolved. */
  readonly onResolve: (() => void) | undefined;
  readonly onApply: () => void;
  readonly onDiscard: () => void;
}) {
  const t = useT();
  switch (outcome.kind) {
    case "reply":
      return (
        <>
          <p className="mint-panel mint-prose">{outcome.text}</p>
          {onResolve && (
            <Button icon="check" className="mint-btn-sm" onClick={onResolve}>
              {t("annotations.resolve")}
            </Button>
          )}
        </>
      );
    case "missing":
      return (
        <p className="mint-notice mint-notice-warn whitespace-pre-wrap">
          {t("annotationReview.missing", { material: outcome.text })}
        </p>
      );
    case "unanswered":
      return <p className="mint-hint">{t("annotationReview.unanswered")}</p>;
    case "edit": {
      const undecided = outcome.status === "preview";
      return (
        <ProposedSelectionEdit
          before={sent.excerpt}
          after={outcome.text}
          label={label}
          status={outcome.status}
          source={source}
          blocked={blocked ?? (undecided && !range ? "boundaries" : undefined)}
          busy={busy}
          onApply={undecided && range ? onApply : undefined}
          onDiscard={undecided ? onDiscard : undefined}
        />
      );
    }
  }
}
