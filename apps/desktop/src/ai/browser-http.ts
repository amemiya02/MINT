/** Shared hardened browser `fetch` and bounded stream readers for AI & MCP transports. */

export interface SecureFetchOptions {
  readonly method: "POST" | "DELETE";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

export function fetchSecure(url: string, options: SecureFetchOptions): Promise<Response> {
  const timeout = AbortSignal.timeout(options.timeoutMs);
  return fetch(url, {
    method: options.method,
    headers: options.headers,
    body: options.body,
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
}

/**
 * Read a `ReadableStream` up to `limit` bytes, calling `onChunk` for each chunk.
 * Returning `false` from `onChunk` stops reading early cleanly.
 */
export async function readBoundedStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  limit: number,
  overflowError: string,
  onChunk: (chunk: Uint8Array) => boolean | undefined,
): Promise<void> {
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.length;
      if (bytes > limit) throw overflowError;
      if (onChunk(next.value) === false) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Decode a response body as UTF-8 up to `limit` bytes, returning `null` if missing or oversized. */
export async function readBoundedText(response: Response, limit: number): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = "";
  try {
    await readBoundedStream(reader, limit, "overflow", (chunk) => {
      text += decoder.decode(chunk, { stream: true });
      return undefined;
    });
    return text + decoder.decode();
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
