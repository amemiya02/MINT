import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { isWithin, parentPath, relativePath } from "../../paths.ts";
import { usePlatform } from "../../platform/context.ts";
import { tabName } from "../../tabs/tab-name.ts";
import { isComposing } from "../../ui/composing.ts";
import { Button, Checkbox, CloseButton, ErrorNotice, Select, Working } from "../../ui/controls.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useModalDialog } from "../../window/useModalDialog.ts";
import { InlineMessage } from "../InlineMessage.tsx";
import { useStore } from "../observable.ts";
import { ProposedSelectionEdit } from "../ProposedSelectionEdit.tsx";
import { currentText, reviewStatus } from "../session/suggestion-ledger.ts";
import { isBusy } from "../session/writing-session.ts";
import { useLoaded } from "../useLoaded.ts";
import type { SavedReviewLink, WritingTaskOpenResult } from "../writing-tasks.ts";
import { useSession } from "./session-context.ts";
import { useDraft } from "./useDraft.ts";

const filters = ["pending", "dismissed", "commented", "all"] as const;
type Filter = (typeof filters)[number];
type Entry = ReturnType<typeof useEntries>[number];

/** All suggestions of the task in the order of the document, each with the section it is in. */
function useEntries() {
  const t = useT();
  const { session, tab } = useSession();
  const { editor } = session.origin;
  const draft = useDraft(editor);
  const turns = useStore(session.ledger, (state) => state.turns);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Edits move the headings.
  const sections = useMemo(() => {
    const parents: { level: number; text: string }[] = [];
    return editor.getOutline().map(({ level, text, from }, index) => {
      while (parents.length && (parents.at(-1)?.level ?? 0) >= level) parents.pop();
      parents.push({ level, text });
      return { id: String(index), name: parents.map((parent) => parent.text).join(" › "), from };
    });
  }, [editor, draft]);

  return turns
    .flatMap((turn, index) =>
      (turn.suggestions ?? []).map((suggestion, position) => {
        const { from, to } = suggestion.range.current();
        const located = suggestion.range.hasBoundaries();
        const at = located ? sections.findLastIndex((section) => section.from <= from) : -1;
        const next = sections[at + 1];
        const outside = !located
          ? "writing.review.unlocated"
          : sections.length
            ? "writing.review.intro"
            : "writing.scope.document";
        return {
          key: `${index}:${suggestion.id}`,
          turn: index,
          position,
          range: { from, to },
          located,
          before: suggestion.before,
          after: suggestion.after,
          current: currentText(suggestion, draft),
          pending: reviewStatus(suggestion, draft) === "preview",
          status: reviewStatus(suggestion, draft),
          note: suggestion.note,
          spansSections: located && next !== undefined && to > next.from,
          section: sections[at] ?? { id: located ? "intro" : "unlocated", name: t(outside) },
          blocked: tab.external ? ("disk" as const) : located ? undefined : ("boundaries" as const),
        };
      }),
    )
    .sort((left, right) => left.range.from - right.range.from);
}

/** Still waits for a decision: a commented proposal is one the author came back to later. */
function isOpen(entry: Entry) {
  return entry.pending && !entry.note;
}

/** Review the suggestions of a task one by one, section by section. */
export function SectionReview({
  onOpenFile,
  onClose,
}: {
  readonly onOpenFile: (link: SavedReviewLink) => Promise<WritingTaskOpenResult>;
  readonly onClose: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const { editor } = session.origin;
  const showSource = useStore(session, (state) => state.showSource);
  const busy = useStore(session, isBusy);
  const entries = useEntries();
  const { props, close } = useModalDialog(onClose);
  const heading = useRef<HTMLHeadingElement>(null);
  const [selected, setSelected] = useState(session.getState().reviewSelection);
  const [section, setSection] = useState("");
  const [filter, setFilter] = useState<Filter>("pending");
  const [batchCount, setBatchCount] = useState<number>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [commenting, setCommenting] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [switching, setSwitching] = useState(false);
  const moving = deciding || switching;
  const disabled = busy || moving;

  const bySection = new Map<string, Entry[]>();
  for (const entry of entries) {
    const items = bySection.get(entry.section.id);
    if (items) items.push(entry);
    else bySection.set(entry.section.id, [entry]);
  }
  const scope = bySection.get(section) ?? entries;
  const open = scope.filter(isOpen);
  const visible = {
    pending: open,
    dismissed: scope.filter(({ status }) => status === "discarded"),
    commented: scope.filter(({ note }) => note),
    all: scope,
  }[filter];
  const current = visible.find((entry) => entry.key === selected) ?? visible[0];
  const position = current ? visible.indexOf(current) : -1;
  const number = current ? String(entries.indexOf(current) + 1) : "";
  const total = String(entries.length);
  const locatedSection = bySection.get(section)?.[0]?.section;
  const canAcceptSection = open.some(
    (entry) => !entry.spansSections && !entry.blocked && entry.current === entry.before,
  );
  // A table row or a part of a formula makes sense only inside its whole block.
  const block = current?.located ? editor.getComparisonBlock(current.range) : null;
  const text = editor.getText();
  const prefix = block && current ? text.slice(block.from, current.range.from) : "";
  const suffix = block && current ? text.slice(current.range.to, block.to) : "";
  const currentKey = current?.key;
  const changeType = t(
    !current?.before
      ? "writing.review.addition"
      : !current.after
        ? "writing.review.deletion"
        : "writing.review.replacement",
  );

  const followSelection = useEffectEvent((key: string | undefined) => {
    session.setReviewSelection(key);
    if (!current?.located) return;
    const { from, to } = current.range;
    editor.setSelection({ anchor: from, head: to, scrollIntoView: "start" });
  });
  useEffect(() => followSelection(currentKey), [currentKey]);
  // On opening, and after each decision: the same proposal can remain visible, for example when
  // the others in its section require comparison.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Each request moves the focus once.
  useEffect(() => heading.current?.focus(), [focusRequest]);

  function choose(key: string | undefined) {
    setCommenting(false);
    setSelected(key);
  }

  function move(entry: Entry | undefined) {
    choose(entry?.key);
    setFocusRequest((request) => request + 1);
  }

  function advance() {
    const index = current ? scope.indexOf(current) : -1;
    const next = scope.slice(index + 1).find(isOpen) ?? scope.slice(0, index).find(isOpen);
    setFilter("pending");
    move(next);
  }

  async function decide(act: () => boolean | Promise<boolean>) {
    if (deciding) return;
    setDeciding(true);
    try {
      if (await act()) advance();
      else heading.current?.focus();
    } finally {
      setDeciding(false);
    }
  }

  async function acceptRemaining() {
    if (deciding) return;
    setDeciding(true);
    try {
      const places = open.filter((entry) => !entry.spansSections);
      setBatchCount(await session.acceptAll(places, text));
      setFilter("pending");
      move(undefined);
    } finally {
      setDeciding(false);
    }
  }

  return (
    <dialog
      {...props}
      aria-label={t("writing.review.title")}
      className="mint-dialog m-auto max-h-[85vh] w-[min(48rem,calc(100%-2rem))] flex-col overflow-hidden p-0 text-[13px] open:flex"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !isComposing(event)) event.stopPropagation();
      }}
      onCancel={(event) => {
        if (switching) event.preventDefault();
        else props.onCancel(event);
      }}
    >
      <header className="flex items-center justify-between gap-2 py-2.5 ps-4 pe-2.5">
        <h2 className="mint-dialog-title">{t("writing.review.title")}</h2>
        <CloseButton onClick={close} disabled={switching} />
      </header>
      <div className="flex flex-wrap items-end gap-2 border-b border-(--mint-line) px-4 pb-3">
        <ReviewFile
          disabled={disabled}
          switching={switching}
          onSwitching={setSwitching}
          onOpenFile={onOpenFile}
        />
        <Select
          label={t("writing.review.section")}
          controlClass="max-w-full"
          disabled={moving}
          value={locatedSection ? section : ""}
          onChange={(value) => {
            setSection(value);
            choose(undefined);
          }}
          none={t("writing.review.allSections")}
        >
          {[...bySection].map(([id, items]) => (
            <option key={id} value={id}>
              {t("writing.review.distribution", {
                section: items[0]?.section.name ?? "",
                pending: String(items.filter(isOpen).length),
                total: String(items.length),
              })}
            </option>
          ))}
        </Select>
        <Select
          label={t("writing.review.status")}
          controlClass="max-w-full"
          disabled={moving}
          value={filter}
          onChange={(value) => {
            setFilter(value as Filter);
            choose(undefined);
          }}
        >
          {filters.map((value) => (
            <option key={value} value={value}>
              {t(`writing.review.filter.${value}`)}
            </option>
          ))}
        </Select>
        {locatedSection && (
          <Button disabled={disabled || !canAcceptSection} onClick={() => void acceptRemaining()}>
            {t("writing.review.acceptSection", { section: locatedSection.name })}
          </Button>
        )}
      </div>
      {/* flex-auto, not flex-1: in a dialog of automatic height WebKitGTK resolves a zero
          flex basis to no height at all and the review disappears. */}
      <div className="mint-scroll flex min-h-0 flex-auto flex-col gap-2 overflow-y-auto px-4 py-3 *:shrink-0">
        {batchCount !== undefined && (
          <p role="status" className="mint-notice flex items-center gap-1.5">
            <Icon name="check" size={14} className="shrink-0 text-(--mint-success-fg)" />
            {batchCount === 1
              ? t("writing.review.acceptedOne")
              : t("writing.review.accepted", { count: String(batchCount) })}
          </p>
        )}
        <h3
          ref={heading}
          tabIndex={-1}
          className={
            current
              ? "rounded-sm font-medium"
              : "flex flex-col items-center gap-2 rounded-sm py-10 font-normal text-(--mint-muted)"
          }
        >
          {!current && <Icon name="check" size={22} />}
          {current
            ? t("writing.review.position", {
                type: block
                  ? t("writing.review.blockType", {
                      block: t(`writing.review.${block.kind}`),
                      type: changeType,
                    })
                  : changeType,
                index: number,
                total,
              })
            : t("writing.review.empty")}
        </h3>
        {current && (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                onClick={() => move(visible[position - 1])}
                disabled={position <= 0 || moving}
              >
                {t("writing.review.previous")}
              </Button>
              <Button
                onClick={() => move(visible[position + 1])}
                disabled={position >= visible.length - 1 || moving}
              >
                {t("writing.review.next")}
              </Button>
              <Checkbox
                className="ms-auto text-[12.5px] text-(--mint-muted)"
                checked={showSource}
                onChange={session.setShowSource}
                label={t("writing.edit.source")}
              />
            </div>
            {current.pending && current.spansSections && (
              <p className="mint-notice">{t("writing.review.spansSections")}</p>
            )}
            <ProposedSelectionEdit
              label={t("writing.edit.position", { index: number, total })}
              before={current.before}
              after={current.after}
              review={{
                before: prefix + (current.pending ? current.current : current.before) + suffix,
                after: prefix + current.after + suffix,
              }}
              status={current.status}
              current={
                current.pending && current.current !== current.before ? current.current : undefined
              }
              blocked={current.pending ? current.blocked : undefined}
              source={showSource}
              busy={disabled}
              onApply={
                current.pending && !current.blocked
                  ? () => void decide(() => session.accept(current, current.current))
                  : undefined
              }
              onDiscard={
                current.pending ? () => void decide(() => session.discard(current)) : undefined
              }
              onRestore={
                current.status === "discarded"
                  ? () => {
                      session.updateSuggestion(current, { status: "preview" });
                      setFilter(current.note ? "commented" : "pending");
                      move(current);
                    }
                  : undefined
              }
            />
            {current.note && (
              <p className="flex gap-2 whitespace-pre-wrap wrap-anywhere">
                <Icon name="comment" size={14} className="mt-0.5 shrink-0 text-(--mint-muted)" />
                {current.note}
              </p>
            )}
            {current.pending && !commenting && (
              <Button
                icon="comment"
                className="mint-btn-ghost self-start"
                disabled={disabled}
                onClick={() => setCommenting(true)}
              >
                {t("writing.review.comment")}
              </Button>
            )}
            {commenting && (
              <InlineMessage
                label={t("writing.review.commentText")}
                initial={current.note}
                submit={t("writing.review.saveComment")}
                onSubmit={(note) => {
                  session.updateSuggestion(current, { note });
                  advance();
                }}
              />
            )}
          </>
        )}
      </div>
    </dialog>
  );
}

/** The document under review, or the way to the reviews of other documents beside it. */
function ReviewFile({
  disabled,
  switching,
  onSwitching,
  onOpenFile,
}: {
  readonly disabled: boolean;
  readonly switching: boolean;
  readonly onSwitching: (switching: boolean) => void;
  readonly onOpenFile: (link: SavedReviewLink) => Promise<WritingTaskOpenResult>;
}) {
  const t = useT();
  const { tab, folder: open } = useSession();
  const { path } = tab;
  const { writingTasks } = usePlatform();
  const folder = open && (!path || isWithin(path, open)) ? open : path && parentPath(path);
  const { value: files = [], failed } = useLoaded(async () => {
    const reviews = folder ? await writingTasks.listReviewsInFolder(folder) : [];
    return reviews
      .filter((review) => review.path !== path)
      .sort((a, b) => a.path.localeCompare(b.path) || a.title.localeCompare(b.title));
  }, [folder, path, writingTasks]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<MessageKey>();

  async function openSelected() {
    const target = files.find((entry) => entry.id === selected);
    if (!target || disabled) return;
    onSwitching(true);
    setError(undefined);
    let result: WritingTaskOpenResult = false;
    try {
      result = await onOpenFile(target);
      if (result === true) return;
    } catch {
      // The selected document or its task may have disappeared since listing it.
    }
    onSwitching(false);
    setError(
      result === "temporary"
        ? "writing.temporary.closeBeforeOpening"
        : "writing.review.fileOpenFailed",
    );
  }

  return (
    <>
      {files.length > 0 && folder ? (
        <>
          <Select
            label={t("writing.review.file")}
            controlClass="max-w-full"
            disabled={disabled}
            value={selected}
            onChange={setSelected}
            none={path ? relativePath(folder, path) : tabName(t, tab)}
          >
            {files.map((entry, index) => {
              const name = relativePath(folder, entry.path);
              const repeated = [files[index - 1], files[index + 1]].some(
                (other) => other?.path === entry.path,
              );
              return (
                <option key={entry.id} value={entry.id}>
                  {repeated ? `${name} · ${entry.title}` : name}
                </option>
              );
            })}
          </Select>
          <Button disabled={disabled || !selected} onClick={() => void openSelected()}>
            {t("writing.review.openFile")}
          </Button>
        </>
      ) : (
        <p className="flex w-full items-center gap-1.5 font-medium wrap-anywhere">
          <Icon name="file" size={14} className="shrink-0 text-(--mint-muted)" />
          {tabName(t, tab)}
        </p>
      )}
      {switching && <Working message="writing.review.openingFile" />}
      <ErrorNotice
        className="basis-full"
        message={error ?? (failed && "writing.review.filesUnavailable")}
      />
    </>
  );
}
