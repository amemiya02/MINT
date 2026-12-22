import type { CodeBlockRenderer, DocumentLink, LinkTarget } from "@mint/editor";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { WritingAssistant, type WritingAssistantRequest } from "../ai/WritingAssistant.tsx";
import type {
  SavedWritingTask,
  WritingTaskOpenRequest,
  WritingTaskOpenResult,
} from "../ai/writing-tasks.ts";
import { createImageHost, type ImageSaveFailure } from "../assets/image-host.ts";
import { EditorPane } from "../EditorPane.tsx";
import type { FolderIndex } from "../folder/folder-index.ts";
import { resolveDocumentLink } from "../folder/wikilinks.ts";
import { useT } from "../i18n/index.ts";
import { isAbsolutePath, isDocumentPath } from "../paths.ts";
import type { Platform } from "../platform/platform.ts";
import { useDialect } from "../settings/useDialect.ts";
import { useSettings, useSettingsStore } from "../settings/useSettings.ts";
import { useTabStore } from "../tabs/context.ts";
import { ExternalChangeNotice } from "../tabs/ExternalChangeNotice.tsx";
import type { Tab, TabStore } from "../tabs/tab-store.ts";
import { Notice } from "../ui/Notice.tsx";
import { FormattingToolbar } from "./FormattingToolbar.tsx";
import { LinkPreview } from "./LinkPreview.tsx";

const Proofreading = lazy(async () => ({
  default: (await import("../ai/Proofreading.tsx")).Proofreading,
}));

/** Every open tab keeps its editor mounted, so undo history and selection survive switching. */
export function TabPanel({
  tab,
  wikilinkIndex,
  onLinkError,
  codeBlockRenderers,
  active,
  visible,
  platform,
  folder,
  askWriting,
  writingTaskRestore,
  settingsOpen,
  onAskWriting,
  onWritingTasks,
  onOpenWritingReview,
  onOpenSettings,
  onModeChange,
  onEditorChange,
  onEdited,
  drafting,
}: {
  readonly tab: Tab;
  /** The documents wikilinks lead to; `null` where they are not recognised. */
  readonly wikilinkIndex: FolderIndex | null;
  readonly onLinkError: (message: string) => void;
  readonly codeBlockRenderers: readonly CodeBlockRenderer[];
  readonly active: boolean;
  readonly visible: boolean;
  readonly platform: Platform;
  readonly folder: string | null;
  readonly askWriting: WritingAssistantRequest | null;
  readonly writingTaskRestore: WritingTaskOpenRequest | null;
  readonly settingsOpen: boolean;
  readonly onAskWriting: () => void;
  readonly onWritingTasks: () => void;
  readonly onOpenWritingReview: (
    task: SavedWritingTask,
    returnToTab: number,
  ) => Promise<WritingTaskOpenResult>;
  readonly onOpenSettings: () => void;
  readonly onModeChange: () => void;
  /** The tab's editor was created or destroyed. */
  readonly onEditorChange: () => void;
  readonly onEdited: (id: number) => void;
  readonly drafting: ReactNode;
}) {
  const store = useTabStore();
  const { id, path } = tab;
  const activate = useCallback(() => store.activate(id), [store, id]);
  const [preview, setPreview] = useState<DocumentLink | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Tabbing into a pane's toolbar activates the pane with focus already in the right place.
    if (active && !panel.current?.contains(document.activeElement)) store.editor(id)?.focus();
  }, [store, id, active]);
  const onReady = useCallback(
    (editor: Parameters<TabStore["attachEditor"]>[1]) => {
      store.attachEditor(id, editor);
      onEditorChange();
    },
    [store, id, onEditorChange],
  );
  const onChange = useCallback(
    (fromHistory: boolean) => {
      store.markChanged(id, fromHistory);
      onEdited(tab.documentId);
    },
    [store, id, onEdited, tab.documentId],
  );
  const currentPath = useRef(path);
  currentPath.current = path;
  const dialect = useDialect(wikilinkIndex !== null);
  const t = useT();
  const settings = useSettingsStore();
  const { formattingToolbar, proofreading, proofreadingModel } = useSettings().settings;
  const editor = store.editor(id);
  const canProofread =
    active &&
    !settingsOpen &&
    !tab.external &&
    (path === null || isDocumentPath(path)) &&
    proofreading &&
    proofreadingModel;
  const [imageFailure, setImageFailure] = useState<ImageSaveFailure | null>(null);
  const [imageHost] = useState(() =>
    createImageHost(
      platform,
      () => currentPath.current,
      () => settings.getSnapshot().settings,
      setImageFailure,
    ),
  );
  const onOpenLink = useCallback(
    async (link: LinkTarget) => {
      if (link.kind === "external") {
        void platform.openExternal(link.url);
      } else if (!link.path && link.fragment) {
        store.revealHeading(id, link.fragment);
      } else {
        const result = await resolveDocumentLink(wikilinkIndex, path, link, t);
        if ("error" in result) onLinkError(result.error);
        else if (result.path && isAbsolutePath(result.path)) {
          void store.openDocument(
            result.path,
            link.fragment ? { fragment: link.fragment } : undefined,
          );
        }
      }
    },
    [platform, store, path, id, wikilinkIndex, onLinkError, t],
  );
  return (
    <div
      ref={panel}
      role="tabpanel"
      id={`tabpanel-${id}`}
      aria-labelledby={`tab-${id}`}
      hidden={!visible}
      style={{ gridColumn: tab.pane === "primary" ? 1 : 2, gridRow: 1 }}
      onFocus={() => {
        if (!active) store.activate(id);
      }}
      className="relative flex min-w-0 min-h-0 h-full flex-col"
    >
      {preview && active && (
        <LinkPreview
          key={JSON.stringify(preview)}
          wikilinkIndex={wikilinkIndex}
          source={tab}
          link={preview}
          platform={platform}
          onClose={() => {
            setPreview(null);
            store.editor(id)?.focus();
          }}
        />
      )}
      <ExternalChangeNotice tab={tab} />
      {imageFailure && (
        <Notice onDismiss={() => setImageFailure(null)}>
          {imageFailure.folder === null
            ? t("error.untitledImage")
            : t("error.saveImage", { ...imageFailure, folder: imageFailure.folder })}
        </Notice>
      )}
      {drafting}
      {editor && canProofread && (
        <Suspense>
          <Proofreading key={proofreadingModel} editor={editor} modelId={proofreadingModel} />
        </Suspense>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {formattingToolbar && <FormattingToolbar tab={tab} />}
        <WritingAssistant
          editor={editor}
          tab={tab}
          active={active}
          folder={folder}
          askRequest={askWriting}
          taskRestore={writingTaskRestore}
          settingsOpen={settingsOpen}
          onAsk={onAskWriting}
          onTasks={onWritingTasks}
          onOpenReview={onOpenWritingReview}
          onActivate={activate}
          onSettings={onOpenSettings}
        >
          <EditorPane
            codeBlockRenderers={codeBlockRenderers}
            text={tab.text}
            document={tab.document}
            onReady={onReady}
            onChange={onChange}
            onModeChange={onModeChange}
            onOpenLink={onOpenLink}
            onPreviewLink={(link) => {
              store.activate(id);
              setPreview(link);
            }}
            writeClipboardText={platform.writeClipboardText}
            imageHost={imageHost}
            dialect={dialect}
          />
        </WritingAssistant>
      </div>
    </div>
  );
}
