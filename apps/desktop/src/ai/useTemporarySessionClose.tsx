import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import type { TabStore } from "../tabs/tab-store.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";
import { useModalDialog } from "../window/useModalDialog.ts";
import { useAction } from "./useAction.ts";

interface TemporaryClose {
  readonly store: TabStore;
  readonly tabId: number;
  readonly temporary: boolean;
  readonly shouldPromptOnTabClose?: boolean;
  readonly busy: boolean;
  readonly canCleanup: () => boolean;
  readonly onBeforeGuardOpen: () => void;
  readonly cleanup: () => Promise<void>;
  readonly onConfirmed: () => void;
  readonly onReview?: () => void;
}

/** Asks before a temporary session closes, also when its tab is closed. */
export function useTemporarySessionClose(options: TemporaryClose) {
  const { store, tabId, temporary, shouldPromptOnTabClose = true, onReview } = options;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const closeGuard = useRef<((confirmed: boolean) => void) | null>(null);
  const showSession = useEffectEvent(options.onBeforeGuardOpen);

  const ask = temporary && shouldPromptOnTabClose;
  useEffect(() => {
    if (!ask) return;
    const unregister = store.registerCloseGuard(tabId, () => {
      if (closeGuard.current) return Promise.resolve(false);
      store.activate(tabId);
      showSession();
      setConfirmOpen(true);
      return new Promise((resolve) => {
        closeGuard.current = resolve;
      });
    });
    return () => {
      unregister();
      closeGuard.current?.(false);
      closeGuard.current = null;
    };
  }, [ask, store, tabId]);

  function resolveClose(confirmed: boolean) {
    const finish = closeGuard.current;
    closeGuard.current = null;
    setConfirmOpen(false);
    if (confirmed) {
      options.onConfirmed();
      if (!finish) requestAnimationFrame(() => store.editor(tabId)?.focus());
    }
    finish?.(confirmed);
  }

  return {
    confirmOpen,
    openConfirm: () => setConfirmOpen(true),
    dialog: confirmOpen && (
      <TemporarySessionClose
        {...options}
        onClose={resolveClose}
        onReview={
          onReview &&
          (() => {
            resolveClose(false);
            onReview();
          })
        }
      />
    ),
  };
}

function TemporarySessionClose({
  busy,
  canCleanup,
  cleanup,
  onReview,
  onClose,
}: Pick<TemporaryClose, "busy" | "canCleanup" | "cleanup" | "onReview"> & {
  readonly onClose: (confirmed: boolean) => void;
}) {
  const t = useT();
  const { props, close } = useModalDialog(() => onClose(false));
  const description = useId();
  const { busy: closing, problem, run } = useAction();

  async function confirm() {
    if (!canCleanup()) return;
    await cleanup();
    onClose(true);
  }

  return (
    <dialog
      {...props}
      onCancel={(event) => {
        if (closing) event.preventDefault();
        else props.onCancel(event);
      }}
      aria-label={t("writing.temporary.close")}
      aria-describedby={description}
      className="mint-dialog mint-scroll m-auto max-h-[85vh] w-[min(26rem,90vw)] space-y-3 overflow-auto p-5 text-[13px]"
    >
      <h2 className="mint-dialog-title">{t("writing.temporary.close")}</h2>
      <p id={description} className="leading-relaxed">
        {t("writing.temporary.closePrompt")}
      </p>
      {busy && <p className="mint-notice mint-notice-warn">{t("writing.temporary.wait")}</p>}
      <ErrorNotice message={problem && "writing.temporary.cleanupFailed"} />
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Button disabled={closing} onClick={close}>
          {t("unsaved.cancel")}
        </Button>
        {onReview && (
          <Button disabled={closing} onClick={onReview}>
            {t("writing.viewChanges")}
          </Button>
        )}
        <Button
          className="mint-btn-primary"
          disabled={busy || closing}
          onClick={() => void run(confirm, () => true)}
        >
          {t("writing.temporary.close")}
        </Button>
      </div>
    </dialog>
  );
}
