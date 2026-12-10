import { fetchSecure, readBoundedStream } from "./browser-http.ts";
import { type McpTransport, mcpEventResponse, mcpIsEventStream, mcpResponseLimit } from "./mcp.ts";

export const sendBrowserMcpRequest: McpTransport = async (request, signal) => {
  const { endpoint, method, body, session, version } = request;
  const response = await fetchSecure(endpoint, {
    method,
    headers: {
      accept: "application/json, text/event-stream",
      ...(body ? { "content-type": "application/json" } : {}),
      ...(session ? { "mcp-session-id": session } : {}),
      ...(version ? { "mcp-protocol-version": version } : {}),
    },
    body: body && JSON.stringify(body),
    timeoutMs: 15_000,
    signal,
  });
  const contentType = response.headers.get("content-type") ?? undefined;
  const reader = response.body?.getReader();
  if (!response.ok) {
    await reader?.cancel().catch(() => {});
    throw "mcpFailed";
  }
  let text = "";
  if (reader && request.responseId !== undefined) {
    const decoder = new TextDecoder();
    const eventStream = mcpIsEventStream(contentType);
    const boundary = /\r?\n\r?\n/g;
    let scanned = 0;
    const responseId = request.responseId;
    await readBoundedStream(reader, mcpResponseLimit, "mcpFailed", (chunk) => {
      text += decoder.decode(chunk, { stream: true });
      if (!eventStream) return undefined;
      boundary.lastIndex = scanned;
      let match = boundary.exec(text);
      while (match) {
        const event = mcpEventResponse(text.slice(scanned, match.index), responseId);
        scanned = boundary.lastIndex;
        if (event) {
          text = text.slice(0, scanned);
          return false;
        }
        match = boundary.exec(text);
      }
      return undefined;
    });
    text += decoder.decode();
  } else {
    await reader?.cancel().catch(() => {});
  }
  return {
    body: text,
    session: response.headers.get("mcp-session-id") ?? undefined,
    contentType,
  };
};
