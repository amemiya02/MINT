import { fetchSecure, readBoundedStream, readBoundedText } from "./browser-http.ts";
import {
  type ModelRequest,
  type ModelResponseEvent,
  modelResponseLimit,
  modelTimeoutMs,
} from "./model.ts";

export async function sendBrowserModelRequest(
  { url, apiKey, body }: ModelRequest,
  receive: (event: ModelResponseEvent) => void,
  signal?: AbortSignal,
) {
  try {
    const response = await fetchSecure(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(
        body.stream && new URL(url).hostname === "api.openai.com"
          ? { ...body, stream_options: { include_usage: true } }
          : body,
      ),
      timeoutMs: modelTimeoutMs,
      signal,
    });
    if (!response.ok) {
      if (response.status === 400 && (await rejectsContext(response))) throw "materialCapacity";
      await response.body?.cancel().catch(() => {});
      throw response.status;
    }
    receive({ kind: "headers", contentType: response.headers.get("content-type") ?? "" });
    const reader = response.body?.getReader();
    if (!reader) throw "invalidReply";
    await readBoundedStream(reader, modelResponseLimit, "invalidReply", (bytes) => {
      receive({ kind: "data", bytes });
      return undefined;
    });
    receive({ kind: "done" });
  } catch (error) {
    if (signal?.aborted) throw "stopped";
    if (typeof error === "number" || typeof error === "string") throw error;
    if (error instanceof DOMException && error.name === "TimeoutError") throw "timeout";
    throw "network";
  }
}

// Some compatible endpoints use HTTP 400 for context-window errors. Match the structured
// code and bound the amount of error data read just as we bound successful replies.
async function rejectsContext(response: Response): Promise<boolean> {
  const body = await readBoundedText(response, 16 * 1024);
  if (body === null) return false;
  try {
    return JSON.parse(body)?.error?.code === "context_length_exceeded";
  } catch {
    return false;
  }
}
