import { usePlatform } from "../platform/context.ts";
import type { AgentAccess } from "./external-agent.ts";
import { useLoaded } from "./useLoaded.ts";
import { loadWritingRecipients, type WritingRecipient } from "./writing-recipients.ts";

const none: readonly WritingRecipient[] = [];

export type WritingConnections = ReturnType<typeof useWritingRecipients>;

/** The connections that can write now. They load again whenever Settings closes. */
export function useWritingRecipients(paused: boolean, access?: AgentAccess) {
  const platform = usePlatform();
  const { value, loading } = useLoaded(
    () => !paused && loadWritingRecipients(platform, access),
    [platform, paused, access],
  );
  return {
    recipients: value?.available ?? none,
    // Without any connection the view leads to Settings, and does so until the new list is there.
    loading: loading && value?.available.length !== 0,
    loadFailed: !loading && !!value?.failed,
  };
}
