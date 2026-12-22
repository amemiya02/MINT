import {
  type CodeBlockRenderer,
  createEditor,
  type DocumentLink,
  type EditorDialect,
  type EditorSettings,
  type LinkTarget,
  type MintEditor,
  type SharedDocument,
} from "@mint/editor";
import { useEffect, useRef } from "react";
import type { ImageHost } from "./assets/image-host.ts";
import { editorPhrases } from "./editor-phrases.ts";
import { useT } from "./i18n/index.ts";
import { useSettings } from "./settings/useSettings.ts";

interface EditorPaneProps {
  /** Initial file text. The editor is recreated only when the pane is remounted (use a `key`). */
  readonly text: string;
  readonly codeBlockRenderers: readonly CodeBlockRenderer[];
  readonly document: SharedDocument;
  readonly onReady: (editor: MintEditor | null) => void;
  readonly onChange: (fromHistory: boolean) => void;
  readonly onModeChange: () => void;
  /** The user ⌘-clicked a link. */
  readonly onOpenLink: (link: LinkTarget) => void;
  readonly onPreviewLink: (link: DocumentLink) => void;
  readonly writeClipboardText: (text: string) => Promise<void>;
  /** Resolves and saves the document's images. */
  readonly imageHost: ImageHost;
  /** The syntax to recognise; a change applies to the open editor at once. */
  readonly dialect: EditorDialect;
}

/** Mounts the framework-agnostic editor core into React. */
export function EditorPane({
  text,
  document,
  codeBlockRenderers,
  onReady,
  onChange,
  onModeChange,
  onOpenLink,
  onPreviewLink,
  writeClipboardText,
  imageHost,
  dialect,
}: EditorPaneProps) {
  const parent = useRef<HTMLDivElement>(null);
  const t = useT();
  // Taken when the editor is created; a language change applies to editors opened afterwards.
  const phrases = useRef<Record<string, string>>({});
  phrases.current = editorPhrases(t);
  const editor = useRef<MintEditor | null>(null);
  const { settings } = useSettings();
  const editorSettings: EditorSettings = {
    focusMode: settings.focusMode,
    typewriterMode: settings.typewriterMode,
    vim: settings.vimMode,
    spellcheck: settings.spellcheck,
  };
  const callbacks = useRef({
    onReady,
    onChange,
    onModeChange,
    onOpenLink,
    onPreviewLink,
    writeClipboardText,
    imageHost,
    editorSettings,
    dialect,
  });
  callbacks.current = {
    onReady,
    onChange,
    onModeChange,
    onOpenLink,
    onPreviewLink,
    writeClipboardText,
    imageHost,
    editorSettings,
    dialect,
  };

  useEffect(() => {
    if (!parent.current) return;
    const instance = createEditor({
      parent: parent.current,
      text,
      document,
      dialect: callbacks.current.dialect,
      phrases: phrases.current,
      settings: callbacks.current.editorSettings,
      host: {
        previewLink: (link) => callbacks.current.onPreviewLink(link),
        openLink: (link) => callbacks.current.onOpenLink(link),
        writeClipboardText: (text) => callbacks.current.writeClipboardText(text),
        resolveImageUrl: (path) => callbacks.current.imageHost.resolveImageUrl(path),
        saveImage: (file) => callbacks.current.imageHost.saveImage(file),
      },
    });
    const unsubscribe = instance.subscribe((event) => {
      if (event.type === "change" && !event.remote) {
        callbacks.current.onChange(event.fromHistory ?? false);
      }
      if (event.type === "mode") callbacks.current.onModeChange();
    });
    editor.current = instance;
    callbacks.current.onReady(instance);
    return () => {
      unsubscribe();
      callbacks.current.onReady(null);
      editor.current = null;
      instance.destroy();
    };
  }, [text, document]);

  useEffect(() => {
    editor.current?.setDialect(dialect);
  }, [dialect]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: text and document recreate the editor above.
  useEffect(() => {
    editor.current?.setCodeBlockRenderers(codeBlockRenderers);
  }, [codeBlockRenderers, text, document]);

  const { focusMode, typewriterMode, vim, spellcheck } = editorSettings;
  useEffect(() => {
    editor.current?.updateSettings({ focusMode, typewriterMode, vim, spellcheck });
  }, [focusMode, typewriterMode, vim, spellcheck]);

  return <div ref={parent} className="mint-editor h-full" />;
}
