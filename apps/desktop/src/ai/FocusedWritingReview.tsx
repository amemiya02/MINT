import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { relativePath } from "../paths.ts";
import { Icon } from "../ui/Icon.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { ProposedSelectionEdit } from "./ProposedSelectionEdit.tsx";
import type {
  EditStatus,
  SavedReviewLink,
  WritingTaskOpenResult,
  WritingTasksPlatform,
} from "./writing-tasks.ts";

interface ReviewBlock {
  readonly kind: "table" | "formula";
  readonly prefix: string;
  readonly suffix: string;
}

export interface ReviewEntry {
  readonly key: string;
  readonly turn: number;
  readonly position: number;
  readonly before: string;
  readonly after: string;
  readonly current: string;
  readonly status: EditStatus;
  readonly note?: string | undefined;
  readonly blocked?: "disk" | "boundaries" | undefined;
  readonly section: { readonly id: string; readonly name: string };
  readonly spansSections: boolean;
}

const selectClass = "mint-field max-w-full";
const fieldLabel = "mint-label grid min-w-0 gap-1";

const filters = ["pending", "dismissed", "commented", "all"] as const;
type Filter = (typeof filters)[number];

function isPending(entry: ReviewEntry) {
  return entry.status === "preview" && !entry.note;
}

export function FocusedWritingReview({
  entries,
  file,
  path,
  folder,
  tasks,
  onOpenFile,
  initialSelection,
  onSelection,
  onCompare,
  source,
  busy,
  onSource,
  onLocate,
  onDecide,
  onAcceptSection,
  onRestore,
  onComment,
  onClose,
}: {
  readonly entries: readonly ReviewEntry[];
  readonly file: string;
  readonly path: string | null;
  readonly folder: string | null;
  readonly tasks: WritingTasksPlatform;
  readonly onOpenFile: (file: SavedReviewLink) => Promise<WritingTaskOpenResult>;
  readonly initialSelection: string | undefined;
  readonly onSelection: (key: string | undefined) => void;
  readonly onCompare: (entry: ReviewEntry) => ReviewBlock | null;
  readonly source: boolean;
  readonly busy: boolean;
  readonly onSource: (source: boolean) => void;
  readonly onLocate: (entry: ReviewEntry) => void;
  readonly onDecide: (entry: ReviewEntry, accept: boolean) => Promise<boolean>;
  readonly onAcceptSection: (entries: readonly ReviewEntry[]) => Promise<number>;
  readonly onRestore: (entry: ReviewEntry) => void;
  readonly onComment: (entry: ReviewEntry, note: string) => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  const { props, close } = useModalDialog(onClose);
  const heading = useRef<HTMLHeadingElement>(null);
  const [selected, setSelected] = useState(initialSelection);
  const [section, setSection] = useState("");
  const [filter, setFilter] = useState<Filter>("pending");
  const [batchCount, setBatchCount] = useState<number>();
  const [focusRequest, setFocusRequest] = useState(0);
  const focusHeading = useRef(true);
  const [comment, setComment] = useState<string | null>(null);
  const commentInput = useRef<HTMLInputElement>(null);
  const [deciding, setDeciding] = useState(false);
  const [files, setFiles] = useState<readonly SavedReviewLink[]>([]);
  const [selectedFile, setSelectedFile] = useState("");
  const [switching, setSwitching] = useState(false);
  const [fileError, setFileError] = useState<MessageKey>();
  const disabled = busy || deciding || switching;
  const bySection = new Map<string, ReviewEntry[]>();
  for (const entry of entries) {
    const items = bySection.get(entry.section.id);
    if (items) items.push(entry);
    else bySection.set(entry.section.id, [entry]);
  }
  const scope = bySection.get(section) ?? entries;
  const pending = scope.filter(isPending);
  const visible =
    filter === "pending"
      ? pending
      : scope.filter((entry) =>
          filter === "dismissed" ? entry.status === "discarded" : filter === "all" || entry.note,
        );
  const current = visible.find((entry) => entry.key === selected) ?? visible[0];
  const block = useMemo(() => (current ? onCompare(current) : null), [current, onCompare]);
  const position = current ? visible.indexOf(current) : -1;
  const locatedSection = bySection.get(section)?.[0]?.section;
  const canAcceptSection = pending.some(
    (entry) => !entry.spansSections && !entry.blocked && entry.current === entry.before,
  );
  const currentKey = current?.key;
  const changeType = current
    ? t(
        !current.before
          ? "writing.review.addition"
          : !current.after
            ? "writing.review.deletion"
            : "writing.review.replacement",
      )
    : "";
  const followSelection = useEffectEvent((key: string | undefined) => {
    onSelection(key);
    if (current) onLocate(current);
  });

  useEffect(() => {
    if (!folder) return;
    let active = true;
    void tasks.listReviewsInFolder(folder).then(
      (reviews) => {
        if (active)
          setFiles(
            reviews
              .filter((review) => review.path !== path)
              .sort((a, b) => a.path.localeCompare(b.path) || a.title.localeCompare(b.title)),
          );
      },
      () => {
        if (active) setFileError("writing.review.filesUnavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [folder, path, tasks]);

  useEffect(() => {
    followSelection(currentKey);
    if (focusHeading.current) {
      focusHeading.current = false;
      heading.current?.focus();
    }
  }, [currentKey]);

  // After a completed decision the same proposal can remain visible (for example
  // when the others in its section require comparison).
  useEffect(() => {
    if (focusRequest) heading.current?.focus();
  }, [focusRequest]);

  const isCommenting = comment !== null;
  useEffect(() => {
    if (isCommenting) commentInput.current?.focus();
  }, [isCommenting]);

  function move(entry: ReviewEntry | undefined) {
    setComment(null);
    setSelected(entry?.key);
    setFocusRequest((request) => request + 1);
  }

  function advance() {
    const index = current ? scope.indexOf(current) : -1;
    const next = scope.slice(index + 1).find(isPending) ?? scope.slice(0, index).find(isPending);
    setFilter("pending");
    move(next);
  }

  async function decide(accept: boolean) {
    if (!current || deciding) return;
    setDeciding(true);
    try {
      if (await onDecide(current, accept)) advance();
      else heading.current?.focus();
    } finally {
      setDeciding(false);
    }
  }

  async function acceptRemaining() {
    if (deciding) return;
    setDeciding(true);
    try {
      setBatchCount(await onAcceptSection(pending));
      setFilter("pending");
      move(undefined);
    } finally {
      setDeciding(false);
    }
  }

  async function openFile() {
    const target = files.find((entry) => entry.id === selectedFile);
    if (!target || disabled) return;
    setSwitching(true);
    setFileError(undefined);
    let result: WritingTaskOpenResult = false;
    try {
      result = await onOpenFile(target);
      if (result === true) return;
    } catch {
      // The selected document or its task may have disappeared since listing it.
    }
    setSwitching(false);
    setFileError(
      result === "temporary"
        ? "writing.temporary.closeBeforeOpening"
        : "writing.review.fileOpenFailed",
    );
  }

  return (
    <dialog
      {...props}
      aria-label={t("writing.review.title")}
      className="mint-dialog m-auto max-h-[85vh] w-[min(48rem,calc(100%-2rem))] flex-col overflow-hidden p-0 text-[13px] open:flex"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) event.stopPropagation();
      }}
      onCancel={(event) => {
        if (switching) event.preventDefault();
        else props.onCancel(event);
      }}
    >
      <header className="flex items-center justify-between gap-2 py-2.5 ps-4 pe-2.5">
        <h2 className="mint-dialog-title">{t("writing.review.title")}</h2>
        <button type="button" className="mint-icon-btn" onClick={close} disabled={switching}>
          <Icon name="close" />
          <span className="sr-only">{t("settings.close")}</span>
        </button>
      </header>
      <div className="flex flex-wrap items-end gap-2 border-b border-(--mint-line) px-4 pb-3">
        {files.length > 0 && folder ? (
          <>
            <label className={fieldLabel}>
              {t("writing.review.file")}
              <select
                className={selectClass}
                disabled={disabled}
                value={selectedFile}
                onChange={(event) => setSelectedFile(event.target.value)}
              >
                <option value="">{path ? relativePath(folder, path) : file}</option>
                {files.map((entry, index) => {
                  const duplicate =
                    entry.path === files[index - 1]?.path || entry.path === files[index + 1]?.path;
                  const name = relativePath(folder, entry.path);
                  return (
                    <option key={entry.id} value={entry.id}>
                      {duplicate ? `${name} · ${entry.title}` : name}
                    </option>
                  );
                })}
              </select>
            </label>
            <button
              type="button"
              className="mint-btn"
              disabled={disabled || !selectedFile}
              onClick={() => void openFile()}
            >
              {t("writing.review.openFile")}
            </button>
          </>
        ) : (
          <p className="flex w-full items-center gap-1.5 font-medium wrap-anywhere">
            <Icon name="file" size={14} className="shrink-0 text-(--mint-muted)" />
            {file}
          </p>
        )}
        <label className={fieldLabel}>
          {t("writing.review.section")}
          <select
            className={selectClass}
            disabled={deciding || switching}
            value={locatedSection ? section : ""}
            onChange={(event) => {
              setSection(event.target.value);
              setSelected(undefined);
              setComment(null);
            }}
          >
            <option value="">{t("writing.review.allSections")}</option>
            {[...bySection].map(([id, items]) => (
              <option key={id} value={id}>
                {t("writing.review.distribution", {
                  section: items[0]?.section.name ?? "",
                  pending: String(items.filter(isPending).length),
                  total: String(items.length),
                })}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldLabel}>
          {t("writing.review.status")}
          <select
            className={selectClass}
            disabled={deciding || switching}
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as Filter);
              setSelected(undefined);
              setComment(null);
            }}
          >
            {filters.map((value) => (
              <option key={value} value={value}>
                {t(`writing.review.filter.${value}`)}
              </option>
            ))}
          </select>
        </label>
        {locatedSection && (
          <button
            type="button"
            className="mint-btn"
            disabled={disabled || !canAcceptSection}
            onClick={() => void acceptRemaining()}
          >
            {t("writing.review.acceptSection", { section: locatedSection.name })}
          </button>
        )}
      </div>
      {/* flex-auto, not flex-1: in a dialog of automatic height WebKitGTK resolves a zero
          flex basis to no height at all and the review disappears. */}
      <div className="mint-scroll flex min-h-0 flex-auto flex-col gap-2 overflow-y-auto px-4 py-3 *:shrink-0">
        {switching && (
          <p role="status" className="mint-working">
            {t("writing.review.openingFile")}
          </p>
        )}
        {fileError && (
          <p role="alert" className="mint-notice mint-notice-error">
            {t(fileError)}
          </p>
        )}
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
                index: String(entries.indexOf(current) + 1),
                total: String(entries.length),
              })
            : t("writing.review.empty")}
        </h3>
        {current && (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className="mint-btn"
                onClick={() => move(visible[position - 1])}
                disabled={position <= 0 || deciding || switching}
              >
                {t("writing.review.previous")}
              </button>
              <button
                type="button"
                className="mint-btn"
                onClick={() => move(visible[position + 1])}
                disabled={position >= visible.length - 1 || deciding || switching}
              >
                {t("writing.review.next")}
              </button>
              <label className="ms-auto flex items-center gap-1.5 text-[12.5px] text-(--mint-muted)">
                <input
                  type="checkbox"
                  className="mint-check"
                  checked={source}
                  onChange={(event) => onSource(event.target.checked)}
                />
                {t("writing.edit.source")}
              </label>
            </div>
            {current.status === "preview" && current.spansSections && (
              <p className="mint-notice">{t("writing.review.spansSections")}</p>
            )}
            <ProposedSelectionEdit
              label={t("writing.edit.position", {
                index: String(entries.indexOf(current) + 1),
                total: String(entries.length),
              })}
              before={current.before}
              after={current.after}
              review={{
                before:
                  (block?.prefix ?? "") +
                  (current.status === "preview" ? current.current : current.before) +
                  (block?.suffix ?? ""),
                after: (block?.prefix ?? "") + current.after + (block?.suffix ?? ""),
              }}
              status={current.status}
              current={
                current.status === "preview" && current.current !== current.before
                  ? current.current
                  : undefined
              }
              blocked={current.status === "preview" ? current.blocked : undefined}
              source={source}
              busy={disabled}
              onApply={
                current.status === "preview" && !current.blocked
                  ? () => void decide(true)
                  : undefined
              }
              onDiscard={current.status === "preview" ? () => void decide(false) : undefined}
              onRestore={
                current.status === "discarded"
                  ? () => {
                      onRestore(current);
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
            {current.status === "preview" && comment === null && (
              <button
                type="button"
                className="mint-btn mint-btn-ghost self-start"
                disabled={disabled}
                onClick={() => setComment(current.note ?? "")}
              >
                <Icon name="comment" size={14} />
                {t("writing.review.comment")}
              </button>
            )}
            {comment !== null && (
              <form
                className="mint-composer shrink-0"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!comment.trim()) return;
                  onComment(current, comment.trim());
                  advance();
                }}
              >
                <label className="block">
                  <span className="mint-label block px-3 pt-2">
                    {t("writing.review.commentText")}
                  </span>
                  <input
                    ref={commentInput}
                    className="mint-composer-input min-h-0 pt-1"
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                  />
                </label>
                <div className="mint-composer-bar justify-end">
                  <button
                    type="submit"
                    className="mint-btn mint-btn-primary mint-btn-sm"
                    disabled={!comment.trim()}
                  >
                    {t("writing.review.saveComment")}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
