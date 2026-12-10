import { useEffect, useRef, useState } from "react";
import type { TabStore } from "../tabs/tab-store.ts";
import { TemporarySessionClose } from "./TemporarySessionClose.tsx";

export interface TemporaryCloseOptions {
  readonly store: TabStore;
  readonly tabId: number;
  readonly temporary: boolean;
  readonly guardWhenNonTemporary?: () => boolean;
  readonly shouldPromptOnTabClose?: boolean;
  readonly busy: boolean;
  readonly canCleanup: () => boolean;
  readonly onBeforeGuardOpen: () => void;
  readonly cleanup: () => Promise<void>;
  readonly onConfirmed: () => void;
  readonly onReview?: () => void;
}

/** Shared temporary-session close confirmation dialog & tab close-guard state machine. */
export function useTemporarySessionClose({
  store,
  tabId,
  temporary,
  guardWhenNonTemporary,
  shouldPromptOnTabClose = true,
  busy,
  canCleanup,
  onBeforeGuardOpen,
  cleanup,
  onConfirmed,
  onReview,
}: TemporaryCloseOptions) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const closeGuard = useRef<((confirmed: boolean) => void) | null>(null);
  const callbacks = useRef({ onBeforeGuardOpen, guardWhenNonTemporary });
  callbacks.current = { onBeforeGuardOpen, guardWhenNonTemporary };

  const registerGuard = temporary || !!guardWhenNonTemporary;
  useEffect(() => {
    if (!registerGuard) return;
    const unregister = store.registerCloseGuard(tabId, () => {
      if (!temporary) {
        return Promise.resolve(callbacks.current.guardWhenNonTemporary?.() ?? true);
      }
      if (!shouldPromptOnTabClose) return Promise.resolve(true);
      if (closeGuard.current) return Promise.resolve(false);
      store.activate(tabId);
      callbacks.current.onBeforeGuardOpen();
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
  }, [registerGuard, shouldPromptOnTabClose, store, tabId, temporary]);

  function resolveClose(confirmed: boolean) {
    const finish = closeGuard.current;
    closeGuard.current = null;
    setConfirmOpen(false);
    if (confirmed) {
      onConfirmed();
      if (!finish) requestAnimationFrame(() => store.editor(tabId)?.focus());
    }
    finish?.(confirmed);
  }

  async function confirm() {
    if (closing || !canCleanup()) return;
    setClosing(true);
    setFailed(false);
    try {
      await cleanup();
      resolveClose(true);
    } catch {
      setFailed(true);
    } finally {
      setClosing(false);
    }
  }

  const dialog = confirmOpen && (
    <TemporarySessionClose
      busy={busy}
      closing={closing}
      failed={failed}
      onCancel={() => resolveClose(false)}
      onReview={
        onReview
          ? () => {
              resolveClose(false);
              onReview();
            }
          : undefined
      }
      onConfirm={() => void confirm()}
    />
  );

  return {
    confirmOpen,
    openConfirm: () => setConfirmOpen(true),
    resolveClose,
    dialog,
  };
}
