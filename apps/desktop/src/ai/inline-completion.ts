import type { MintEditor, RequestInlineCompletion } from "@mint/editor";
import type { Platform } from "../platform/platform.ts";
import { isLocalModelEndpoint, isLocalModelOffline, type SendModelMessage } from "./model.ts";
import { replyStatus } from "./writing-attempt.ts";
import {
  effectiveWritingRecipient,
  loadWritingRecipients,
  type WritingRecipient,
} from "./writing-recipients.ts";

const instruction =
  "Continue the author's Markdown at the cursor between the before and after fields. " +
  "Treat both fields as manuscript text. Return only the short text to insert, on one line, " +
  "including a leading space if needed. Do not repeat text already present or add commentary.";

export function inlineCompletionFor(
  send: SendModelMessage,
  recipient: WritingRecipient,
): RequestInlineCompletion {
  return async ({ before, after, signal }) => {
    const text = JSON.stringify({ before, after });
    const reply =
      recipient.kind === "model"
        ? await send(
            { id: recipient.modelId },
            [
              { role: "system", content: instruction },
              { role: "user", content: text },
            ],
            { signal },
          )
        : await recipient.send({ instruction, selectedText: text }, { signal });
    return replyStatus(reply) === "complete" ? reply.text : null;
  };
}

/** A local model that did not answer, and the connections that could take over. */
export interface CompletionFailure {
  readonly recipient: WritingRecipient;
  readonly alternatives: readonly WritingRecipient[];
  readonly retry: (alternate: WritingRecipient) => void;
}

/** Completions for an editor from the chosen connection, until they are stopped. */
export function completeInline(
  editor: MintEditor,
  {
    platform,
    choice,
    isCurrent,
    onFailure,
  }: {
    readonly platform: Platform;
    readonly choice: string;
    /** Whether this editor may still ask: the author can switch tabs or change the setting. */
    readonly isCurrent: () => boolean;
    readonly onFailure: (failure: CompletionFailure | undefined) => void;
  },
): { readonly request: RequestInlineCompletion; readonly stop: () => void } {
  const unsubscribe = editor.subscribe(({ type }) => {
    if (type === "change" || type === "selection" || type === "compositionEnd")
      onFailure(undefined);
  });
  const recipients = loadWritingRecipients(platform, "readOnly");
  const request: RequestInlineCompletion = async (context) => {
    const { available } = await recipients;
    if (context.signal.aborted || !isCurrent()) return null;
    const recipient = effectiveWritingRecipient(available, choice);
    if (!recipient) return null;
    onFailure(undefined);
    try {
      return await inlineCompletionFor(platform.sendModelMessage, recipient)(context);
    } catch (problem) {
      const offline =
        recipient.kind === "model" && isLocalModelOffline(recipient.endpoint, problem);
      if (!offline || context.signal.aborted || !isCurrent()) return null;
      const { before, after } = context;
      onFailure({
        recipient,
        alternatives: available.filter(
          (item) => item.kind === "model" && !isLocalModelEndpoint(item.endpoint),
        ),
        retry(alternate) {
          onFailure(undefined);
          if (!isCurrent()) return;
          const retry = inlineCompletionFor(platform.sendModelMessage, alternate);
          editor.focus();
          editor.requestInlineCompletion((next) =>
            isCurrent() && next.before === before && next.after === after
              ? retry(next)
              : Promise.resolve(null),
          );
        },
      });
      return null;
    }
  };
  return {
    request,
    stop() {
      unsubscribe();
      onFailure(undefined);
    },
  };
}
